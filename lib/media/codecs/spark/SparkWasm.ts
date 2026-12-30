import { IVideoDecoder, H263Decoder, registerVideoDecoderFactory } from '@awayfl/swf-loader';

// Sorenson Spark (FLV1) decoder in WebAssembly (spark.wasm), loaded on first Spark use.
// The file is looked up in this order:
// 1. window.AWAYFL_SPARK_WASM_URL, if set
// 2. next to the running script (TestPlayer.js, the UMD bundle, ...)
// 3. the playerglobal package on unpkg, using the package version

const WASM_FILE = 'spark.wasm';
// Updated by copyVersionToIndex on npm version
export const PLAYERGLOBAL_VERSION: string = '0.2.479';

// Max packets / bytes kept for replay while spark.wasm loads; beyond this the stream stays on the TS decoder
const MAX_HISTORY_PACKETS = 256;
const MAX_HISTORY_BYTES = 8 * 1024 * 1024;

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
	if (w.AWAYFL_SPARK_WASM_URL) list.push(w.AWAYFL_SPARK_WASM_URL);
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
	list.push('https://unpkg.com/@awayfl/playerglobal@' + PLAYERGLOBAL_VERSION +
		'/lib/media/codecs/spark/' + WASM_FILE);
	return list;
}

function fetchWasm(urls: string[], i: number): Promise<IWasmExports> {
	if (i >= urls.length) return Promise.reject(new Error('spark.wasm not found'));
	return fetch(urls[i]).then((r) => {
		if (!r.ok) throw new Error('HTTP ' + r.status);
		return r.arrayBuffer();
	}).then((buf) => WebAssembly.instantiate(buf, {})).then((res: any) => {
		return <IWasmExports> (res.instance ? res.instance.exports : res.exports);
	}).catch(() => fetchWasm(urls, i + 1));
}

export function loadSparkWasm(): Promise<void> {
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

// One Spark stream decoded by the WASM module
class WasmSpark implements IVideoDecoder {
	public width: number = 0;
	public height: number = 0;
	public hasAlpha: boolean = false;
	private ptr: number;
	private inPtr: number = 0;
	private inLen: number = 0;
	private decoded: boolean = false;

	constructor() {
		this.ptr = wasmExports.spark_new();
	}

	public isKeyframe(data: Uint8Array): boolean {
		return sparkIsKeyframe(data);
	}

	public decode(data: Uint8Array): boolean {
		const e = wasmExports;
		if (!data.length)
			return this.decoded;
		try {
			if (data.length > this.inLen) {
				if (this.inPtr) e.spark_dealloc(this.inPtr, this.inLen);
				this.inLen = data.length;
				this.inPtr = e.spark_alloc(this.inLen);
			}
			new Uint8Array(e.memory.buffer).set(data, this.inPtr);
			const ok = e.spark_decode(this.ptr, this.inPtr, data.length) !== 0;
			if (ok) {
				this.decoded = true;
				this.width = e.spark_width(this.ptr);
				this.height = e.spark_height(this.ptr);
			}
			return ok;
		} catch (err) {
			return false;
		}
	}

	public toRGBA(out: Uint8ClampedArray): void {
		if (!this.decoded) return;
		const e = wasmExports;
		const p = e.spark_rgba(this.ptr);
		const n = Math.min(out.length, this.width * this.height * 4);
		out.set(new Uint8Array(e.memory.buffer, p, n));
	}

	public free(): void {
		const e = wasmExports;
		if (this.inPtr) e.spark_dealloc(this.inPtr, this.inLen);
		if (this.ptr) e.spark_free(this.ptr);
		this.inPtr = this.ptr = 0;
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

// Starts on the TS decoder while the WASM loads, then replays the packets into WASM
export class SparkLazyDecoder implements IVideoDecoder {
	public hasAlpha: boolean = false;
	private ts: H263Decoder = new H263Decoder();
	private wasm: WasmSpark = null;
	private history: Uint8Array[] = [];
	private historyBytes: number = 0;
	// Set when the replay history exceeds its cap; the stream then stays on the TS decoder
	private keepTS: boolean = false;

	constructor() {
		loadSparkWasm();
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
		return this.ts ? this.ts.isKeyframe(data) : this.wasm.isKeyframe(data);
	}

	// Switch to WASM once loaded, replaying everything decoded so far
	private switchToWasm(): void {
		if (this.wasm || this.keepTS || !wasmExports) return;
		const w = new WasmSpark();
		for (let i = 0; i < this.history.length; i++)
			w.decode(this.history[i]);
		// Keep crop applied by the player (width/height can be reduced after decode)
		w.width = this.ts.width;
		w.height = this.ts.height;
		this.wasm = w;
		this.history = [];
		this.ts = null;
	}

	public decode(data: Uint8Array): boolean {
		if (!this.wasm && wasmExports) this.switchToWasm();
		if (this.wasm) return this.wasm.decode(data);
		if (!wasmFailed && !this.keepTS) {
			this.history.push(data.slice());
			this.historyBytes += data.length;
			if (this.history.length > MAX_HISTORY_PACKETS || this.historyBytes > MAX_HISTORY_BYTES) {
				this.history = [];
				this.keepTS = true;
			}
		}
		return this.ts.decode(data);
	}

	public toRGBA(out: Uint8ClampedArray): void {
		if (!this.wasm && wasmExports) this.switchToWasm();
		if (this.wasm) this.wasm.toRGBA(out);
		else this.ts.toRGBA(out);
	}
}

function sparkFactory(codec: number): IVideoDecoder {
	if (codec === 2) return new SparkLazyDecoder();
	return null;
}

registerVideoDecoderFactory(sparkFactory);
