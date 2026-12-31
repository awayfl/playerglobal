import { IVideoDecoder, registerVideoDecoderFactory, registerVideoCodecPreload } from '@awayfl/swf-loader';
import { loadCodecWasm, codecWasmExports, codecWasmFailed, codecWasmSettled, ReplayHistory } from '../WasmCodec';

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

	public get hasPicture(): boolean {
		return this.decoded;
	}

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

// Queues packets while the WASM loads, then replays those since the last keyframe
export class VP6LazyDecoder implements IVideoDecoder {
	public hasAlpha: boolean;
	private width0: number;
	private height0: number;
	private wasm: WasmVP6 = null;
	private history: ReplayHistory = new ReplayHistory();
	private disposed: boolean = false;
	// Queued packets were dropped at the history cap before the WASM loaded
	private lost: boolean = false;
	// Output size requested by the player before or after the first decode
	private outW: number = -1;
	private outH: number = -1;

	constructor(alpha: boolean, width: number, height: number) {
		this.hasAlpha = alpha;
		this.width0 = width;
		this.height0 = height;
		loadVP6Wasm().then(() => this.switchToWasm());
	}

	// True while the WASM module is still loading
	public get loading(): boolean {
		return !this.disposed && !this.wasm && !codecWasmFailed(WASM_FILE);
	}

	// True once a picture has been decoded
	public get ready(): boolean {
		return !!this.wasm && this.wasm.hasPicture;
	}

	public get width(): number {
		if (this.outW >= 0) return this.outW;
		return this.wasm && this.wasm.hasPicture ? this.wasm.width : this.width0;
	}

	public set width(v: number) {
		this.outW = v;
		if (this.wasm) this.wasm.width = v;
	}

	public get height(): number {
		if (this.outH >= 0) return this.outH;
		return this.wasm && this.wasm.hasPicture ? this.wasm.height : this.height0;
	}

	public set height(v: number) {
		this.outH = v;
		if (this.wasm) this.wasm.height = v;
	}

	public isKeyframe(data: Uint8Array): boolean {
		return vp6IsKeyframe(data, this.hasAlpha);
	}

	// Create the WASM decoder and replay the queued packets
	private switchToWasm(): void {
		if (this.wasm || this.disposed || !wasm()) return;
		const w = new WasmVP6(this.hasAlpha, this.width0, this.height0);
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
			if (this.lost && !this.wasm.hasPicture) {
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

function vp6Factory(codec: number, width: number, height: number): IVideoDecoder {
	if (codec === 4) return new VP6LazyDecoder(false, width, height);
	if (codec === 5) return new VP6LazyDecoder(true, width, height);
	return null;
}

registerVideoDecoderFactory(vp6Factory);

// Preload VP6 when a SWF defines an embedded VP6/VP6A video; null once loaded or failed
registerVideoCodecPreload((codec: number): Promise<void> => {
	if (codec !== 4 && codec !== 5) return null;
	const p = loadVP6Wasm();
	return codecWasmSettled(WASM_FILE) ? null : p;
});
