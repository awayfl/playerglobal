import { IVideoDecoder, VP6Decoder, registerVideoDecoderFactory } from '@awayfl/swf-loader';
import { loadCodecWasm, codecWasmExports, codecWasmFailed, ReplayHistory, CropState } from '../WasmCodec';

// VP6/VP6A decoder in WebAssembly (vp6.wasm), loaded on first VP6 use.

const CODEC_DIR = 'vp6';
const WASM_FILE = 'vp6.wasm';
const WASM_URL_VAR = 'AWAYFL_VP6_WASM_URL';

interface IWasmExports {
	memory: WebAssembly.Memory;
	vp6_alloc(len: number): number;
	vp6_dealloc(ptr: number, len: number): void;
	vp6_new(alpha: number, width: number, height: number): number;
	vp6_free(ptr: number): void;
	vp6_decode(ptr: number, data: number, len: number): number;
	vp6_width(ptr: number): number;
	vp6_height(ptr: number): number;
	vp6_rgba(ptr: number): number;
}

export function loadVP6Wasm(): Promise<void> {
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
	if (h.inPtr) e.vp6_dealloc(h.inPtr, h.inLen);
	if (h.ptr) e.vp6_free(h.ptr);
	h.inPtr = h.ptr = 0;
	h.inLen = 0;
}

// Frees WASM memory of streams whose dispose() was never called
const registry: any = typeof FinalizationRegistry !== 'undefined' ?
	new FinalizationRegistry((h: IWasmHandle) => freeHandle(h)) : null;

// One VP6 stream decoded by the WASM module
class WasmVP6 implements IVideoDecoder {
	public width: number;
	public height: number;
	public hasAlpha: boolean;
	private ptr: number;
	private inPtr: number = 0;
	private inLen: number = 0;
	private decoded: boolean = false;
	private codedW: number = 0;
	private codedH: number = 0;
	private handle: IWasmHandle;

	constructor(alpha: boolean, width: number, height: number) {
		this.hasAlpha = alpha;
		this.width = this.codedW = width;
		this.height = this.codedH = height;
		this.ptr = wasm().vp6_new(alpha ? 1 : 0, width, height);
		this.handle = { ptr: this.ptr, inPtr: 0, inLen: 0 };
		if (registry) registry.register(this, this.handle, this);
	}

	// Picture size before any crop applied by the player
	public get codedWidth(): number {
		return this.codedW;
	}

	public get codedHeight(): number {
		return this.codedH;
	}

	public isKeyframe(data: Uint8Array): boolean {
		const i = this.hasAlpha ? 3 : 0;
		return data.length > i && !(data[i] & 0x80);
	}

	public decode(data: Uint8Array): boolean {
		const e = wasm();
		if (!this.ptr) return false;
		try {
			if (data.length > this.inLen) {
				if (this.inPtr) e.vp6_dealloc(this.inPtr, this.inLen);
				this.inPtr = 0;
				this.inLen = data.length;
				this.inPtr = e.vp6_alloc(this.inLen);
				this.handle.inPtr = this.inPtr;
				this.handle.inLen = this.inLen;
			}
			if (data.length)
				new Uint8Array(e.memory.buffer).set(data, this.inPtr);
			const ok = e.vp6_decode(this.ptr, this.inPtr, data.length) !== 0;
			if (ok) {
				this.decoded = true;
				this.codedW = e.vp6_width(this.ptr);
				this.codedH = e.vp6_height(this.ptr);
			}
			return ok;
		} catch (err) {
			return false;
		}
	}

	public toRGBA(out: Uint8ClampedArray): void {
		if (!this.decoded || !this.ptr) return;
		const e = wasm();
		const p = e.vp6_rgba(this.ptr);
		// vp6_rgba packs rows at the uncropped picture width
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

function vp6IsKeyframe(data: Uint8Array, alpha: boolean): boolean {
	const i = alpha ? 3 : 0;
	return data.length > i && !(data[i] & 0x80);
}

// Starts on the TS decoder while the WASM loads, then replays the packets since the last keyframe
export class VP6LazyDecoder implements IVideoDecoder {
	public hasAlpha: boolean;
	private ts: VP6Decoder;
	private wasm: WasmVP6 = null;
	private history: ReplayHistory = new ReplayHistory();
	private crop: CropState = new CropState();
	private disposed: boolean = false;
	private width0: number;
	private height0: number;
	// Uncropped picture size, tracked from the TS decoder before any crop
	private codedW: number;
	private codedH: number;

	constructor(alpha: boolean, width: number, height: number) {
		this.hasAlpha = alpha;
		this.width0 = this.codedW = width;
		this.height0 = this.codedH = height;
		this.ts = new VP6Decoder(alpha, width, height);
		loadVP6Wasm();
	}

	public get width(): number {
		return this.wasm ? this.wasm.width : (this.ts ? this.ts.width : 0);
	}

	public set width(v: number) {
		const d = this.wasm || this.ts;
		if (d) this.crop.setWidth(d, v);
	}

	public get height(): number {
		return this.wasm ? this.wasm.height : (this.ts ? this.ts.height : 0);
	}

	public set height(v: number) {
		const d = this.wasm || this.ts;
		if (d) this.crop.setHeight(d, v);
	}

	public isKeyframe(data: Uint8Array): boolean {
		return this.ts ? this.ts.isKeyframe(data) : vp6IsKeyframe(data, this.hasAlpha);
	}

	// The TS decoder keeps a crop, so only a larger size means a new picture size
	private trackCoded(): void {
		if (this.ts.width > this.codedW) this.codedW = this.ts.width;
		if (this.ts.height > this.codedH) this.codedH = this.ts.height;
	}

	// Switch to WASM once loaded, replaying packets since the last keyframe
	private switchToWasm(): void {
		if (this.wasm || this.disposed || this.history.overflow || !wasm()) return;
		const w = new WasmVP6(this.hasAlpha, this.width0, this.height0);
		const h = this.history.packets;
		for (let i = 0; i < h.length; i++)
			w.decode(h[i]);
		// Keep crop applied by the player
		if (this.ts.width > 0) w.width = this.ts.width;
		if (this.ts.height > 0) w.height = this.ts.height;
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
			if (ok) this.crop.update(this.wasm, this.wasm.codedWidth, this.wasm.codedHeight);
			return ok;
		}
		if (!codecWasmFailed(WASM_FILE))
			this.history.push(data);
		const ok = this.ts.decode(data);
		if (ok) {
			this.trackCoded();
			this.crop.update(this.ts, this.codedW, this.codedH);
		}
		return ok;
	}

	public toRGBA(out: Uint8ClampedArray): void {
		if (this.disposed) return;
		if (!this.wasm && wasm()) this.switchToWasm();
		if (this.wasm) this.wasm.toRGBA(out);
		else if (this.ts) this.ts.toRGBA(out);
	}

	public dispose(): void {
		this.disposed = true;
		if (this.wasm) this.wasm.dispose();
		this.wasm = null;
		this.ts = null;
		this.history.reset();
	}
}

function vp6Factory(codec: number, width: number, height: number): IVideoDecoder {
	if (codec === 4) return new VP6LazyDecoder(false, width, height);
	if (codec === 5) return new VP6LazyDecoder(true, width, height);
	return null;
}

registerVideoDecoderFactory(vp6Factory);
