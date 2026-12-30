import { PlayerGlobal } from '../../PlayerGlobal';

// Shared lazy loader and replay policy for the WASM video codecs (Spark, VP6).
// A codec .wasm file is looked up in this order:
// 1. window.AWAYFL_<CODEC>_WASM_URL, if set
// 2. next to the running script (TestPlayer.js, the UMD bundle, ...)
// 3. the awayfl-player builtins path (PlayerGlobal.builtinsBaseUrl)
// 4. the playerglobal package on unpkg, using the package version

// Stamped from package.json into the build output by scripts/copyWasmAssets.js
export const PLAYERGLOBAL_VERSION: string = '__PLAYERGLOBAL_VERSION__';

// Max packets / bytes kept for replay while a codec loads; a keyframe starts the history again
export const MAX_HISTORY_PACKETS: number = 300;
export const MAX_HISTORY_BYTES: number = 4 * 1024 * 1024;

export interface ICodecWasm {
	memory: WebAssembly.Memory;
}

interface ICodecState {
	exports: ICodecWasm;
	failed: boolean;
	loading: Promise<void>;
}

const codecs: { [file: string]: ICodecState } = {};

let scriptUrl: string = '';
try {
	const cs: any = typeof document !== 'undefined' ? document.currentScript : null;
	if (cs && cs.src) scriptUrl = cs.src;
} catch (e) { /* ignore */ }

function dirOf(url: string): string {
	const i = url.lastIndexOf('/');
	return i >= 0 ? url.substr(0, i + 1) : '';
}

function add(list: string[], url: string): void {
	if (url && list.indexOf(url) < 0) list.push(url);
}

// codecDir is the folder under lib/media/codecs, e.g. 'spark'
export function wasmCandidates(codecDir: string, file: string, urlVar: string): string[] {
	const list: string[] = [];
	const w: any = typeof window !== 'undefined' ? window : {};
	if (w[urlVar]) add(list, w[urlVar]);
	if (scriptUrl) add(list, dirOf(scriptUrl) + file);
	// Module scripts have no currentScript; use the runtime script tag
	try {
		const scripts = document.getElementsByTagName('script');
		for (let i = 0; i < scripts.length; i++) {
			const src = scripts[i].src;
			if (src && /\/(TestPlayer|playerglobal|awayfl)[^/]*\.js/.test(src))
				add(list, dirOf(src) + file);
		}
	} catch (e) { /* ignore */ }
	try {
		const base = PlayerGlobal.builtinsBaseUrl;
		if (base) add(list, base.charAt(base.length - 1) === '/' ? base + file : base + '/' + file);
	} catch (e) { /* ignore */ }
	add(list, file);
	const ver = PLAYERGLOBAL_VERSION.indexOf('__') < 0 ? '@' + PLAYERGLOBAL_VERSION : '';
	add(list, 'https://unpkg.com/@awayfl/playerglobal' + ver + '/lib/media/codecs/' + codecDir + '/' + file);
	return list;
}

function fetchWasm(urls: string[], i: number): Promise<ICodecWasm> {
	if (i >= urls.length) return Promise.reject(new Error('codec wasm not found'));
	return fetch(urls[i]).then((r) => {
		if (!r.ok) throw new Error('HTTP ' + r.status);
		return r.arrayBuffer();
	}).then((buf) => WebAssembly.instantiate(buf, {})).then((res: any) => {
		return <ICodecWasm> (res.instance ? res.instance.exports : res.exports);
	}).catch(() => fetchWasm(urls, i + 1));
}

export function loadCodecWasm(codecDir: string, file: string, urlVar: string): Promise<void> {
	let s = codecs[file];
	if (!s) {
		s = codecs[file] = { exports: null, failed: false, loading: null };
		if (typeof WebAssembly === 'undefined' || typeof fetch === 'undefined') {
			s.failed = true;
			s.loading = Promise.resolve();
		} else {
			const st = s;
			st.loading = fetchWasm(wasmCandidates(codecDir, file, urlVar), 0).then((e) => {
				st.exports = e;
			}, () => {
				st.failed = true;
			});
		}
	}
	return s.loading;
}

export function codecWasmExports<T extends ICodecWasm>(file: string): T {
	const s = codecs[file];
	return s ? <T> s.exports : null;
}

export function codecWasmFailed(file: string): boolean {
	const s = codecs[file];
	return !s || s.failed;
}

// Packets decoded on the TS decoder since the last keyframe, replayed into WASM
export class ReplayHistory {
	public packets: Uint8Array[] = [];
	public bytes: number = 0;
	// Set when the history passed its cap; cleared again at the next keyframe
	public overflow: boolean = false;

	// A keyframe makes earlier packets unnecessary
	public reset(): void {
		this.packets = [];
		this.bytes = 0;
		this.overflow = false;
	}

	public push(data: Uint8Array): void {
		if (this.overflow) return;
		if (this.packets.length >= MAX_HISTORY_PACKETS || this.bytes + data.length > MAX_HISTORY_BYTES) {
			this.packets = [];
			this.bytes = 0;
			this.overflow = true;
			return;
		}
		this.packets.push(data.slice());
		this.bytes += data.length;
	}
}

// Keeps the cropped output size of a lazy decoder without changing the TS decoder's dimensions
export class CropState {
	private codedW: number = 0;
	private codedH: number = 0;
	private cropW: number = 0;
	private cropH: number = 0;
	private outW: number = 0;
	private outH: number = 0;
	private hasW: boolean = false;
	private hasH: boolean = false;
	private buffer: Uint8ClampedArray = null;

	// Call after a successful decode with the coded picture size
	public update(codedW: number, codedH: number): void {
		if (codedW !== this.codedW || codedH !== this.codedH) {
			this.codedW = codedW;
			this.codedH = codedH;
			this.cropW = this.cropH = 0;
		}
		this.outW = codedW - this.cropW;
		this.outH = codedH - this.cropH;
		this.hasW = this.hasH = true;
	}

	// Apply the output size to the WASM decoder, whose converter uses it
	public apply(dec: { width: number; height: number }): void {
		dec.width = this.outW;
		dec.height = this.outH;
	}

	public getWidth(dec: { width: number }): number {
		return this.hasW ? this.outW : dec.width;
	}

	public getHeight(dec: { height: number }): number {
		return this.hasH ? this.outH : dec.height;
	}

	public setWidth(v: number): void {
		this.outW = v;
		this.hasW = true;
		this.cropW = this.codedW > v ? this.codedW - v : 0;
	}

	public setHeight(v: number): void {
		this.outH = v;
		this.hasH = true;
		this.cropH = this.codedH > v ? this.codedH - v : 0;
	}

	// Convert the full TS picture, then copy the cropped area
	public toRGBA(ts: { width: number; height: number; toRGBA(out: Uint8ClampedArray): void },
		out: Uint8ClampedArray): void {
		const srcW = ts.width, srcH = ts.height;
		const w = this.getWidth(ts), h = this.getHeight(ts);
		if (w === srcW && h === srcH) {
			ts.toRGBA(out);
			return;
		}
		const size = srcW * srcH * 4;
		if (!this.buffer || this.buffer.length !== size)
			this.buffer = new Uint8ClampedArray(size);
		ts.toRGBA(this.buffer);
		const cw = Math.max(0, Math.min(w, srcW));
		const ch = Math.max(0, Math.min(h, srcH));
		for (let y = 0; y < ch && (y + 1) * cw * 4 <= out.length; y++) {
			const s = y * srcW * 4;
			out.set(this.buffer.subarray(s, s + cw * 4), y * cw * 4);
		}
	}

	public dispose(): void {
		this.buffer = null;
	}
}
