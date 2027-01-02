import { IVideoDecoder, registerVideoDecoderFactory, registerVideoCodecPreload } from '@awayfl/swf-loader';
import { loadCodecWasm, codecWasmExports, codecWasmFailed, codecWasmSettled, ReplayHistory } from '../WasmCodec';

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

// Picture type bits in the Spark header (picture type 0 is intra)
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

// Queues packets while the WASM loads, then replays those since the last keyframe
export class SparkLazyDecoder implements IVideoDecoder {
	public hasAlpha: boolean = false;
	private wasm: WasmSpark = null;
	private history: ReplayHistory = new ReplayHistory();
	private disposed: boolean = false;
	// Queued packets were dropped at the history cap before the WASM loaded
	private lost: boolean = false;
	// Output size requested by the player before or after the first decode
	private outW: number = -1;
	private outH: number = -1;

	constructor() {
		loadSparkWasm().then(() => this.switchToWasm());
	}

	// True while the WASM module is still loading
	public get loading(): boolean {
		return !this.disposed && !this.wasm && !codecWasmFailed(WASM_FILE);
	}

	// True once a picture has been decoded
	public get ready(): boolean {
		return !!this.wasm && this.wasm.codedWidth > 0;
	}

	public get width(): number {
		if (this.outW >= 0) return this.outW;
		return this.wasm ? this.wasm.width : 0;
	}

	public set width(v: number) {
		this.outW = v;
		if (this.wasm) this.wasm.width = v;
	}

	public get height(): number {
		if (this.outH >= 0) return this.outH;
		return this.wasm ? this.wasm.height : 0;
	}

	public set height(v: number) {
		this.outH = v;
		if (this.wasm) this.wasm.height = v;
	}

	public isKeyframe(data: Uint8Array): boolean {
		return sparkIsKeyframe(data);
	}

	// Create the WASM decoder and replay the queued packets
	private switchToWasm(): void {
		if (this.wasm || this.disposed || !wasm()) return;
		const w = new WasmSpark();
		if (!this.history.overflow) {
			const h = this.history.packets;
			for (let i = 0; i < h.length; i++)
				w.decode(h[i]);
		}
		this.wasm = w;
		this.applySize();
		this.lost = this.history.overflow;
		this.history.reset();
	}

	private codedW: number = 0;
	private codedH: number = 0;

	// Output is the coded size unless the player cropped it; a size change drops the crop
	private applySize(): void {
		const w = this.wasm;
		if (w.codedWidth !== this.codedW || w.codedHeight !== this.codedH) {
			this.codedW = w.codedWidth;
			this.codedH = w.codedHeight;
			this.outW = this.outH = -1;
		}
		if (this.codedW > 0) {
			w.width = this.outW >= 0 ? this.outW : this.codedW;
			w.height = this.outH >= 0 ? this.outH : this.codedH;
		}
	}

	public decode(data: Uint8Array): boolean {
		if (this.disposed) return false;
		if (!this.wasm && data.length && this.isKeyframe(data))
			this.history.reset();
		if (!this.wasm && wasm()) this.switchToWasm();
		if (this.wasm) {
			// Packets lost to the history cap cannot be replayed; wait for a keyframe
			if (this.lost && !this.wasm.codedWidth) {
				if (!(data.length && this.isKeyframe(data))) return false;
				this.lost = false;
			}
			const ok = this.wasm.decode(data);
			if (ok) this.applySize();
			return ok;
		}
		if (!codecWasmFailed(WASM_FILE))
			this.history.push(data);
		return false;
	}

	public toRGBA(out: Uint8ClampedArray): void {
		if (this.disposed) return;
		if (!this.wasm && wasm()) this.switchToWasm();
		if (this.wasm) this.wasm.toRGBA(out);
	}

	public dispose(): void {
		this.disposed = true;
		if (this.wasm) this.wasm.dispose();
		this.wasm = null;
		this.history.reset();
	}
}

function sparkFactory(codec: number): IVideoDecoder {
	if (codec === 2) return new SparkLazyDecoder();
	return null;
}

registerVideoDecoderFactory(sparkFactory);

// Preload Spark when a SWF defines an embedded Spark video; null once loaded or failed
registerVideoCodecPreload((codec: number): Promise<void> => {
	if (codec !== 2) return null;
	const p = loadSparkWasm();
	return codecWasmSettled(WASM_FILE) ? null : p;
});
