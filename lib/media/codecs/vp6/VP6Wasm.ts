import { IVideoDecoder, VP6Decoder, registerVideoDecoderFactory } from '@awayfl/swf-loader';

// VP6/VP6A decoder in WebAssembly (vp6.wasm), loaded on first VP6 use.
// The file is looked up in this order:
// 1. window.AWAYFL_VP6_WASM_URL, if set
// 2. next to the running script (TestPlayer.js, the UMD bundle, ...)
// 3. <awayfl-player builtins path>/vp6.wasm, if the runtime config has one
// 4. the playerglobal package on unpkg, using the running playerglobal version

const WASM_FILE = 'vp6.wasm';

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

let wasmExports: IWasmExports = null;
let wasmFailed: boolean = false;
let wasmLoading: Promise<void> = null;
let scriptUrl: string = '';
try {
	const cs: any = typeof document !== 'undefined' ? document.currentScript : null;
	if (cs && cs.src) scriptUrl = cs.src;
} catch (e) { /* ignore */ }

function dirOf(url: string): string {
	const i = url.lastIndexOf('/');
	return i >= 0 ? url.substr(0, i + 1) : '';
}

function wasmCandidates(): string[] {
	const list: string[] = [];
	const w: any = typeof window !== 'undefined' ? window : {};
	if (w.AWAYFL_VP6_WASM_URL) list.push(w.AWAYFL_VP6_WASM_URL);
	if (scriptUrl) list.push(dirOf(scriptUrl) + WASM_FILE);
	// Module scripts have no currentScript; use the runtime script tag
	try {
		const scripts = document.getElementsByTagName('script');
		for (let i = 0; i < scripts.length; i++) {
			const src = scripts[i].src;
			if (src && /\/(TestPlayer|playerglobal|awayfl)[^/]*\.js/.test(src)) {
				const u = dirOf(src) + WASM_FILE;
				if (list.indexOf(u) < 0) list.push(u);
			}
		}
	} catch (e) { /* ignore */ }
	list.push(WASM_FILE);
	// Published with the package, resolvable on unpkg
	const ver = PLAYERGLOBAL_VERSION.indexOf('__') < 0 ? '@' + PLAYERGLOBAL_VERSION : '';
	list.push('https://unpkg.com/@awayfl/playerglobal' + ver +
		'/lib/media/codecs/vp6/' + WASM_FILE);
	return list;
}

// Stamped from package.json during build
const PLAYERGLOBAL_VERSION: string = '__PLAYERGLOBAL_VERSION__';
const MAX_HISTORY_FRAMES: number = 300;
const MAX_HISTORY_BYTES: number = 4 * 1024 * 1024;

function fetchWasm(urls: string[], i: number): Promise<IWasmExports> {
	if (i >= urls.length) return Promise.reject(new Error('vp6.wasm not found'));
	return fetch(urls[i]).then((r) => {
		if (!r.ok) throw new Error('HTTP ' + r.status);
		return r.arrayBuffer();
	}).then((buf) => WebAssembly.instantiate(buf, {})).then((res: any) => {
		return <IWasmExports> (res.instance ? res.instance.exports : res.exports);
	}).catch(() => fetchWasm(urls, i + 1));
}

export function loadVP6Wasm(): Promise<void> {
	if (!wasmLoading) {
		if (typeof WebAssembly === 'undefined' || typeof fetch === 'undefined') {
			wasmFailed = true;
			wasmLoading = Promise.resolve();
		} else {
			wasmLoading = fetchWasm(wasmCandidates(), 0).then((e) => {
				wasmExports = e;
			}, () => {
				wasmFailed = true;
			});
		}
	}
	return wasmLoading;
}

// One VP6 stream decoded by the WASM module
class WasmVP6 implements IVideoDecoder {
	public width: number;
	public height: number;
	public hasAlpha: boolean;
	private ptr: number;
	private inPtr: number = 0;
	private inLen: number = 0;
	private decoded: boolean = false;

	constructor(alpha: boolean, width: number, height: number) {
		this.hasAlpha = alpha;
		this.width = width;
		this.height = height;
		this.ptr = wasmExports.vp6_new(alpha ? 1 : 0, width, height);
	}

	public isKeyframe(data: Uint8Array): boolean {
		const i = this.hasAlpha ? 3 : 0;
		return data.length > i && !(data[i] & 0x80);
	}

	public decode(data: Uint8Array): boolean {
		const e = wasmExports;
		try {
			if (data.length > this.inLen) {
				if (this.inPtr) e.vp6_dealloc(this.inPtr, this.inLen);
				this.inLen = data.length;
				this.inPtr = e.vp6_alloc(this.inLen);
			}
			if (data.length)
				new Uint8Array(e.memory.buffer).set(data, this.inPtr);
			const ok = e.vp6_decode(this.ptr, this.inPtr, data.length) !== 0;
			if (ok) {
				this.decoded = true;
				this.width = e.vp6_width(this.ptr);
				this.height = e.vp6_height(this.ptr);
			}
			return ok;
		} catch (err) {
			return false;
		}
	}

	public toRGBA(out: Uint8ClampedArray): void {
		if (!this.decoded) return;
		const e = wasmExports;
		const p = e.vp6_rgba(this.ptr);
		const n = Math.min(out.length, this.width * this.height * 4);
		out.set(new Uint8Array(e.memory.buffer, p, n));
	}

	public free(): void {
		const e = wasmExports;
		if (this.inPtr) e.vp6_dealloc(this.inPtr, this.inLen);
		if (this.ptr) e.vp6_free(this.ptr);
		this.inPtr = this.ptr = 0;
	}
}

// Starts on the TS decoder while the WASM loads, then replays the packets into WASM
export class VP6LazyDecoder implements IVideoDecoder {
	public hasAlpha: boolean;
	private ts: VP6Decoder;
	private wasm: WasmVP6 = null;
	private history: Uint8Array[] = [];
	private historyBytes: number = 0;
	private historyOverflow: boolean = false;
	private width0: number;
	private height0: number;

	constructor(alpha: boolean, width: number, height: number) {
		this.hasAlpha = alpha;
		this.width0 = width;
		this.height0 = height;
		this.ts = new VP6Decoder(alpha, width, height);
		loadVP6Wasm();
	}

	public get width(): number {
		return this.wasm ? this.wasm.width : this.ts.width;
	}

	public set width(v: number) {
		if (this.wasm) this.wasm.width = v;
		else this.ts.width = v;
	}

	public get height(): number {
		return this.wasm ? this.wasm.height : this.ts.height;
	}

	public set height(v: number) {
		if (this.wasm) this.wasm.height = v;
		else this.ts.height = v;
	}

	public isKeyframe(data: Uint8Array): boolean {
		return this.wasm ? this.wasm.isKeyframe(data) : this.ts.isKeyframe(data);
	}

	// Switch to WASM once loaded, replaying packets since the last keyframe
	private switchToWasm(): void {
		if (this.wasm || !wasmExports || this.historyOverflow) return;
		const w = new WasmVP6(this.hasAlpha, this.width0, this.height0);
		for (let i = 0; i < this.history.length; i++)
			w.decode(this.history[i]);
		// Keep crop applied by the player (width/height can be reduced after decode)
		if (this.ts.width > 0) w.width = this.ts.width;
		if (this.ts.height > 0) w.height = this.ts.height;
		this.wasm = w;
		this.history = [];
		this.historyBytes = 0;
		this.ts = null;
	}

	public decode(data: Uint8Array): boolean {
		if (!this.wasm && this.isKeyframe(data)) {
			this.history = [];
			this.historyBytes = 0;
			this.historyOverflow = false;
		}
		if (!this.wasm && wasmExports && !this.historyOverflow)
			this.switchToWasm();
		if (this.wasm) return this.wasm.decode(data);
		if (!wasmFailed && !this.historyOverflow) {
			if (this.history.length < MAX_HISTORY_FRAMES && this.historyBytes + data.length <= MAX_HISTORY_BYTES) {
				this.history.push(data.slice());
				this.historyBytes += data.length;
			} else {
				this.history = [];
				this.historyBytes = 0;
				this.historyOverflow = true;
			}
		}
		return this.ts.decode(data);
	}

	public toRGBA(out: Uint8ClampedArray): void {
		if (!this.wasm && wasmExports && !this.historyOverflow)
			this.switchToWasm();
		if (this.wasm) this.wasm.toRGBA(out);
		else this.ts.toRGBA(out);
	}
}

function vp6Factory(codec: number, width: number, height: number): IVideoDecoder {
	if (codec === 4) return new VP6LazyDecoder(false, width, height);
	if (codec === 5) return new VP6LazyDecoder(true, width, height);
	return null;
}

registerVideoDecoderFactory(vp6Factory);
