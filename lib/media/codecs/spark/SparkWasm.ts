import { IVideoDecoder, H263Decoder, registerVideoDecoderFactory } from '@awayfl/swf-loader';
import { loadCodecWasm, codecWasmExports, codecWasmFailed, ReplayHistory, CropState } from '../WasmCodec';

// Sorenson Spark (FLV1) decoder in WebAssembly (spark.wasm), loaded on first Spark use.

const CODEC_DIR = 'spark';
const WASM_FILE = 'spark.wasm';
const WASM_URL_VAR = 'AWAYFL_SPARK_WASM_URL';

interface IWasmExports {
	memory: WebAssembly.Memory;
	spark_alloc(len: number): number;
	spark_dealloc(ptr: number, len: number): void;
	spark_new(): number;
	spark_free(ptr: number): void;
	spark_decode(ptr: number, data: number, len: number): number;
	spark_width(ptr: number): number;
	spark_height(ptr: number): number;
	spark_rgba(ptr: number): number;
}

export function loadSparkWasm(): Promise<void> {
	return loadCodecWasm(CODEC_DIR, WASM_FILE, WASM_URL_VAR);
}

function wasm(): IWasmExports {
	return codecWasmExports<IWasmExports>(WASM_FILE);
}

interface IWasmHandle {
	ptr: number;
	inPtr: number;
	inLen: number;
}

function freeHandle(h: IWasmHandle): void {
	const e = wasm();
	if (!e) return;
	if (h.inPtr) e.spark_dealloc(h.inPtr, h.inLen);
	if (h.ptr) e.spark_free(h.ptr);
	h.inPtr = h.ptr = 0;
	h.inLen = 0;
}

// Frees WASM memory of streams whose dispose() was never called
const registry: any = typeof FinalizationRegistry !== 'undefined' ?
	new FinalizationRegistry((h: IWasmHandle) => freeHandle(h)) : null;

// One Spark stream decoded by the WASM module
class WasmSpark implements IVideoDecoder {
	public width: number = 0;
	public height: number = 0;
	public hasAlpha: boolean = false;
	private ptr: number;
	private inPtr: number = 0;
	private inLen: number = 0;
	private decoded: boolean = false;
	private codedW: number = 0;
	private codedH: number = 0;
	private handle: IWasmHandle;

	constructor() {
		this.ptr = wasm().spark_new();
		this.handle = { ptr: this.ptr, inPtr: 0, inLen: 0 };
		if (registry) registry.register(this, this.handle, this);
	}

	// Coded picture size, before any crop applied by the player
	public get codedWidth(): number {
		return this.codedW;
	}

	public get codedHeight(): number {
		return this.codedH;
	}

	public isKeyframe(data: Uint8Array): boolean {
		return sparkIsKeyframe(data);
	}

	public decode(data: Uint8Array): boolean {
		const e = wasm();
		if (!this.ptr) return false;
		if (!data.length)
			return this.decoded;
		try {
			if (data.length > this.inLen) {
				if (this.inPtr) e.spark_dealloc(this.inPtr, this.inLen);
				this.inPtr = 0;
				this.inLen = data.length;
				this.inPtr = e.spark_alloc(this.inLen);
				this.handle.inPtr = this.inPtr;
				this.handle.inLen = this.inLen;
			}
			new Uint8Array(e.memory.buffer).set(data, this.inPtr);
			const ok = e.spark_decode(this.ptr, this.inPtr, data.length) !== 0;
			if (ok) {
				this.decoded = true;
				this.codedW = e.spark_width(this.ptr);
				this.codedH = e.spark_height(this.ptr);
			}
			return ok;
		} catch (err) {
			return false;
		}
	}

	public toRGBA(out: Uint8ClampedArray): void {
		if (!this.decoded || !this.ptr) return;
		const e = wasm();
		const p = e.spark_rgba(this.ptr);
		const srcW = this.codedW;
		const w = Math.min(this.width, srcW);
		const h = Math.min(this.height, this.codedH);
		if (w === srcW && out.length >= w * h * 4) {
			out.set(new Uint8Array(e.memory.buffer, p, w * h * 4));
			return;
		}
		// Cropped width: copy row by row using the decoded width as source stride
		const src = new Uint8Array(e.memory.buffer);
		for (let y = 0; y < h && (y + 1) * w * 4 <= out.length; y++) {
			const s = p + y * srcW * 4;
			out.set(src.subarray(s, s + w * 4), y * w * 4);
		}
	}

	public dispose(): void {
		if (registry) registry.unregister(this);
		freeHandle(this.handle);
		this.ptr = this.inPtr = 0;
		this.decoded = false;
	}
}

// Picture type bits in the Spark header (same as H263Decoder.isKeyframe)
function sparkIsKeyframe(data: Uint8Array): boolean {
	if (data.length < 5) return true;
	let bit = 30;
	const read = (n: number): number => {
		let v = 0;
		for (let i = 0; i < n; i++, bit++)
			v = (v << 1) | ((data[bit >> 3] >> (7 - (bit & 7))) & 1);
		return v;
	};
	const f = read(3);
	bit += f === 0 ? 16 : f === 1 ? 32 : 0;
	if ((bit >> 3) + 1 > data.length) return true;
	return read(2) === 0;
}

// Starts on the TS decoder while the WASM loads, then replays the packets since the last keyframe
export class SparkLazyDecoder implements IVideoDecoder {
	public hasAlpha: boolean = false;
	private ts: H263Decoder = new H263Decoder();
	private wasm: WasmSpark = null;
	private history: ReplayHistory = new ReplayHistory();
	private crop: CropState = new CropState();
	private disposed: boolean = false;

	constructor() {
		loadSparkWasm();
	}

	public get width(): number {
		const d: { width: number } = this.wasm || this.ts;
		return d ? this.crop.getWidth(d) : 0;
	}

	public set width(v: number) {
		if (this.wasm || this.ts) {
			this.crop.setWidth(v);
			if (this.wasm) this.wasm.width = v;
		}
	}

	public get height(): number {
		const d: { height: number } = this.wasm || this.ts;
		return d ? this.crop.getHeight(d) : 0;
	}

	public set height(v: number) {
		if (this.wasm || this.ts) {
			this.crop.setHeight(v);
			if (this.wasm) this.wasm.height = v;
		}
	}

	public isKeyframe(data: Uint8Array): boolean {
		return this.ts ? this.ts.isKeyframe(data) : sparkIsKeyframe(data);
	}

	// Switch to WASM once loaded, replaying packets since the last keyframe
	private switchToWasm(): void {
		if (this.wasm || this.disposed || this.history.overflow || !wasm()) return;
		const w = new WasmSpark();
		const h = this.history.packets;
		for (let i = 0; i < h.length; i++)
			w.decode(h[i]);
		// Keep crop applied by the player
		if (this.ts.width > 0) w.width = this.crop.getWidth(this.ts);
		if (this.ts.height > 0) w.height = this.crop.getHeight(this.ts);
		this.wasm = w;
		this.history.reset();
		this.ts = null;
	}

	public decode(data: Uint8Array): boolean {
		if (this.disposed) return false;
		if (!this.wasm && data.length && this.isKeyframe(data))
			this.history.reset();
		if (!this.wasm && wasm()) this.switchToWasm();
		if (this.wasm) {
			const ok = this.wasm.decode(data);
			if (ok) {
				this.crop.update(this.wasm.codedWidth, this.wasm.codedHeight);
				this.crop.apply(this.wasm);
			}
			return ok;
		}
		if (!codecWasmFailed(WASM_FILE))
			this.history.push(data);
		const ok = this.ts.decode(data);
		if (ok) this.crop.update(this.ts.width, this.ts.height);
		return ok;
	}

	public toRGBA(out: Uint8ClampedArray): void {
		if (this.disposed) return;
		if (!this.wasm && wasm()) this.switchToWasm();
		if (this.wasm) this.wasm.toRGBA(out);
		else if (this.ts) this.crop.toRGBA(this.ts, out);
	}

	public dispose(): void {
		this.disposed = true;
		if (this.wasm) this.wasm.dispose();
		this.wasm = null;
		this.ts = null;
		this.history.reset();
		this.crop.dispose();
	}
}

function sparkFactory(codec: number): IVideoDecoder {
	if (codec === 2) return new SparkLazyDecoder();
	return null;
}

registerVideoDecoderFactory(sparkFactory);
