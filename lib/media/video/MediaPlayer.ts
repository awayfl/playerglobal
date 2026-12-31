import { AudioManager } from '@awayjs/core';
import { BitmapImage2D } from '@awayjs/stage';
import { createVideoDecoder, createVideoImage, IVideoDecoder } from '@awayfl/swf-loader';
import { FLVDemuxer, IFLVScript } from './FLVDemuxer';
import { extractAudio, IRemuxed, remuxFLV } from './MP4Remuxer';

export interface IMediaHost {
	onReady(): void;
	onError(): void;
	onEnded(): void;
	onFrame(): void;
	onScript(s: IFLVScript): void;
	onFallback?(): boolean;
	onCodecError?(): void;
}

// Shared media element handling
export abstract class MediaBase {
	public image: BitmapImage2D = null;
	public width: number = 0;
	public height: number = 0;
	public bytesLoaded: number = 0;
	public bytesTotal: number = 0;
	public decodedFrames: number = 0;
	public fps: number = 0;
	public videoCodec: number = 0;
	public audioCodec: number = 0x80;
	public flv: FLVDemuxer = null;
	public ready: boolean = false;
	protected host: IMediaHost;
	protected el: HTMLMediaElement = null;
	protected url: string = null;
	protected paused: boolean = false;
	protected closed: boolean = false;
	protected volume: number = 1;
	protected timer: any = 0;
	protected scriptIdx: number = 0;
	protected blocked: boolean = false;
	private unblock: () => void;

	constructor(host: IMediaHost) {
		this.host = host;
		this.unblock = () => {
			this.stopWaiting();
			if (this.el && this.blocked) {
				this.blocked = false;
				this.el.muted = false;
			}
		};
	}

	public abstract get time(): number;
	public abstract get duration(): number;
	public abstract get buffered(): number;

	public startScripts(): void {
		this.runScripts(0);
	}

	protected setup(el: HTMLMediaElement): void {
		this.el = el;
		el.preload = 'auto';
		el.setAttribute('playsinline', '');
		(<HTMLVideoElement> el).playsInline = true;
		this.applyVolume();
	}

	protected startElement(): void {
		if (!this.el || this.paused || this.closed || (this.blocked && !this.el.muted)) return;
		const el = this.el;
		const p: any = el.play();
		if (p && p.catch) {
			p.catch((e: any) => {
				if (this.closed || this.el !== el || !e || e.name !== 'NotAllowedError') return;
				// Autoplay with sound was blocked: continue muted until user input
				this.blocked = true;
				el.muted = true;
				window.addEventListener('pointerdown', this.unblock, true);
				window.addEventListener('keydown', this.unblock, true);
				if (!this.paused && el.muted) {
					const q: any = el.play();
					if (q && q.catch) q.catch(() => {});
				}
			});
		}
	}

	private stopWaiting(): void {
		window.removeEventListener('pointerdown', this.unblock, true);
		window.removeEventListener('keydown', this.unblock, true);
	}

	public setVolume(v: number): void {
		this.volume = v;
		this.applyVolume();
	}

	protected applyVolume(): void {
		if (!this.el) return;
		let master = AudioManager.getVolume();
		if (!(master >= 0)) master = 1;
		const v = Math.max(0, Math.min(1, this.volume * master));
		if (this.el.volume !== v) this.el.volume = v;
	}

	protected startTimer(): void {
		if (!this.timer)
			this.timer = setInterval(() => this.tick(), 16);
	}

	protected abstract tick(): void;

	protected runScripts(t: number): void {
		if (!this.flv) return;
		const s = this.flv.scripts;
		while (!this.closed && this.scriptIdx < s.length && s[this.scriptIdx].time <= t)
			this.host.onScript(s[this.scriptIdx++]);
	}

	protected transferState(from: MediaBase): void {
		this.scriptIdx = from.scriptIdx;
		this.decodedFrames = from.decodedFrames;
		this.image = from.image;
		this.width = from.width;
		this.height = from.height;
	}

	protected skipScripts(t: number): void {
		if (!this.flv) return;
		const s = this.flv.scripts;
		this.scriptIdx = 0;
		while (this.scriptIdx < s.length && s[this.scriptIdx].time <= t) this.scriptIdx++;
	}

	public pause(): void {
		this.paused = true;
		if (this.el) this.el.pause();
	}

	public resume(): void {
		this.paused = false;
		if (this.ready) this.startElement();
	}

	public close(): void {
		this.closed = true;
		clearInterval(this.timer);
		this.timer = 0;
		this.stopWaiting();
		if (this.el) {
			this.el.onerror = this.el.onended = this.el.onloadeddata = this.el.onseeked = this.el.onprogress = null;
			this.el.pause();
			this.el.removeAttribute('src');
			this.el.load();
			this.el = null;
		}
		if (this.url) URL.revokeObjectURL(this.url);
		this.url = null;
	}
}

export interface IMediaPlayer {
	image: BitmapImage2D;
	width: number;
	height: number;
	bytesLoaded: number;
	bytesTotal: number;
	decodedFrames: number;
	fps: number;
	videoCodec: number;
	audioCodec: number;
	flv: FLVDemuxer;
	ready: boolean;
	time: number;
	duration: number;
	buffered: number;
	setVolume(v: number): void;
	pause(): void;
	resume(): void;
	seek(t: number): number;
	startScripts(): void;
	close(): void;
}

// Browser-decoded playback through an HTML5 video element
export class HTMLMediaPlayer extends MediaBase {
	private ctx: CanvasRenderingContext2D;
	private lastTime: number = -1;
	private xhr: XMLHttpRequest = null;
	private cors: boolean = true;
	private src: string;

	private continueAt: number = -1;

	public get time(): number {
		if (this.continueAt >= 0) return this.continueAt;
		return this.el && this.ready ? this.el.currentTime : 0;
	}

	public get pendingFallback(): boolean {
		return this.continueAt >= 0;
	}

	// Continue from a player that failed during playback
	public continueFrom(from: MediaBase): void {
		this.transferState(from);
		this.continueAt = from.time;
		const el = this.el;
		el.addEventListener('loadedmetadata', () => {
			if (this.closed || this.continueAt < 0) return;
			const t = Math.max(0, this.duration ? Math.min(this.continueAt, this.duration) : this.continueAt);
			if (t > 0) el.currentTime = t;
		}, { once: true });
	}

	public get duration(): number {
		const d = this.el ? this.el.duration : 0;
		return isFinite(d) ? d : 0;
	}

	public get buffered(): number {
		if (!this.el) return 0;
		const b = this.el.buffered, t = this.el.currentTime;
		for (let i = 0; i < b.length; i++)
			if (b.start(i) <= t + 0.1 && b.end(i) >= t) return b.end(i) - t;
		return 0;
	}

	public load(src: string): void {
		this.src = src;
		this.videoCodec = 7;
		const el = document.createElement('video');
		this.setup(el);
		el.crossOrigin = 'anonymous';
		this.bind(el);
		el.src = src;
		el.load();
		// The element does not report sizes
		const xhr = this.xhr = new XMLHttpRequest();
		xhr.open('HEAD', src);
		xhr.onload = () => {
			if (xhr.status < 400) this.bytesTotal = parseInt(xhr.getResponseHeader('Content-Length')) || 0;
			this.progress();
		};
		xhr.send();
	}

	public static supports(r: IRemuxed): boolean {
		const MS = (<any> window).MediaSource || (<any> window).ManagedMediaSource;
		return !!MS && MS.isTypeSupported(r.mime);
	}

	private side: HTMLAudioElement = null;
	private sideUrl: string = null;

	public loadFLV(flv: FLVDemuxer, r: IRemuxed, size: number, sideAudio: Blob = null): void {
		if (sideAudio) {
			this.side = new Audio();
			this.sideUrl = URL.createObjectURL(sideAudio);
			this.side.src = this.sideUrl;
		}
		this.flv = flv;
		this.bytesLoaded = this.bytesTotal = size;
		this.videoCodec = 7;
		if (flv.audioCodec >= 0) this.audioCodec = flv.audioCodec;
		this.fps = flv.duration > 0 ? flv.video.length / flv.duration : 0;
		const el = document.createElement('video');
		this.setup(el);
		this.bind(el);
		const MS = (<any> window).MediaSource || (<any> window).ManagedMediaSource;
		const ms: MediaSource = new MS();
		el.disableRemotePlayback = true;
		ms.addEventListener('sourceopen', () => {
			if (this.closed || ms.sourceBuffers.length) return;
			try {
				ms.duration = r.duration;
				const sb = ms.addSourceBuffer(r.mime);
				let stage = 0;
				sb.addEventListener('updateend', () => {
					if (this.closed || ms.readyState !== 'open') return;
					if (stage++ === 0) sb.appendBuffer(<any> r.media);
					else if (ms.readyState === 'open') ms.endOfStream();
				});
				sb.appendBuffer(<any> r.init);
			} catch (e) {
				console.warn('[NetStream]', e);
				this.host.onError();
			}
		});
		this.url = URL.createObjectURL(ms);
		el.src = this.url;
	}

	private progress(): void {
		if (!this.flv && this.bytesTotal && this.duration)
			this.bytesLoaded = Math.min(this.bytesTotal, Math.round(this.bytesTotal * (this.time + this.buffered) / this.duration));
	}

	private bind(el: HTMLVideoElement): void {
		el.onprogress = () => this.progress();
		el.onerror = () => {
			if (this.closed) return;
			if (!this.ready && !this.flv && this.cors && this.src) {
				// Retry without CORS; frames then cannot be read back
				this.cors = false;
				el.removeAttribute('crossorigin');
				el.src = this.src;
				el.load();
				return;
			}
			this.host.onError();
		};
		el.onloadeddata = () => {
			if (this.closed || this.ready) return;
			this.ready = true;
			this.width = el.videoWidth;
			this.height = el.videoHeight;
			if (this.width && this.height) {
				const c = document.createElement('canvas');
				c.width = this.width;
				c.height = this.height;
				this.ctx = <any> c.getContext('2d', <any> { willReadFrequently: true });
				this.image = createVideoImage(this.width, this.height, false);
			}
			this.progress();
			this.continueAt = -1;
			this.host.onReady();
			if (this.closed) return;
			this.capture(true);
			this.startElement();
			this.playSide();
			this.startTimer();
		};
		el.onseeked = () => this.capture(true);
		el.onended = () => {
			if (this.closed) return;
			this.capture(false);
			this.runScripts(Infinity);
			if (!this.closed) this.host.onEnded();
		};
	}

	protected tick(): void {
		if (this.closed) return;
		this.applyVolume();
		if (this.paused) return;
		this.runScripts(this.time);
		this.capture(false);
	}

	private capture(force: boolean): void {
		const el = <HTMLVideoElement> this.el;
		if (!el || !this.ctx || el.readyState < 2) return;
		if (!force && el.currentTime === this.lastTime) return;
		this.lastTime = el.currentTime;
		try {
			this.ctx.drawImage(el, 0, 0, this.width, this.height);
			this.image.getDataInternal(true).set(this.ctx.getImageData(0, 0, this.width, this.height).data);
		} catch (e) {
			console.warn('[NetStream] cannot read video frames', e);
			this.ctx = null;
			return;
		}
		this.image.invalidateGPU();
		this.decodedFrames++;
		this.host.onFrame();
	}

	private playSide(): void {
		if (!this.side || this.paused || !this.ready) return;
		this.side.volume = this.el.volume;
		this.side.currentTime = this.el.currentTime;
		const p: any = this.side.play();
		if (p && p.catch) p.catch(() => {});
	}

	public pause(): void {
		super.pause();
		if (this.side) this.side.pause();
	}

	public resume(): void {
		super.resume();
		this.playSide();
	}

	public setVolume(v: number): void {
		super.setVolume(v);
		if (this.side && this.el) this.side.volume = this.el.volume;
	}

	public seek(t: number): number {
		if (this.continueAt >= 0 && !this.ready) {
			t = Math.max(0, this.duration ? Math.min(t, this.duration) : t);
			this.continueAt = t;
			this.skipScripts(t);
			if (this.el && this.el.readyState >= 1) this.el.currentTime = t;
			return t;
		}
		t = Math.max(0, this.duration ? Math.min(t, this.duration) : t);
		this.skipScripts(t);
		if (this.el) this.el.currentTime = t;
		this.playSide();
		return t;
	}

	public close(): void {
		if (this.side) {
			this.side.pause();
			this.side.removeAttribute('src');
			URL.revokeObjectURL(this.sideUrl);
			this.side = null;
		}
		if (this.xhr) {
			this.xhr.onload = null;
			this.xhr.abort();
		}
		super.close();
	}
}

// Software-decoded FLV playback
export class SoftwareMediaPlayer extends MediaBase {
	public streaming: boolean = false;
	private dec: IVideoDecoder;
	private idx: number = -1;
	// Last packet index whose picture was drawn
	private shown: number = -1;
	private clock: number = 0;
	private stamp: number = 0;
	private ended: boolean = false;
	// Audio waits while a lazy decoder loads, so sound stays in sync with the first picture
	private audioHeld: boolean = false;

	// True while the decoder's WASM module is still loading
	private get decoderLoading(): boolean {
		return !!this.dec && (<any> this.dec).loading === true;
	}

	public load(flv: FLVDemuxer, size: number, streaming: boolean = false): void {
		this.flv = flv;
		this.streaming = streaming;
		this.bytesLoaded = this.bytesTotal = size;
		this.videoCodec = flv.videoCodec;
		if (flv.audioCodec >= 0) this.audioCodec = flv.audioCodec;
		this.dec = createVideoDecoder(flv.videoCodec);
		if (!this.dec && flv.videoCodec)
			console.warn('[NetStream] unsupported video codec ' + flv.videoCodec);
		if (!streaming) {
			this.fps = flv.duration > 0 ? flv.video.length / flv.duration : 0;
			const blob = extractAudio(flv);
			if (blob) {
				this.setup(new Audio());
				this.url = URL.createObjectURL(blob);
				this.el.src = this.url;
			}
		}
		setTimeout(() => {
			if (this.closed) return;
			this.ready = true;
			this.stamp = performance.now();
			this.host.onReady();
			if (this.closed) return;
			if (this.decoderLoading)
				this.audioHeld = true;
			else
				this.startElement();
			this.startTimer();
			this.tick();
		}, 0);
	}

	public get time(): number {
		return Math.round(this.clock * 1000) / 1000;
	}

	public get duration(): number {
		return this.flv.duration;
	}

	public get buffered(): number {
		return Math.max(0, this.flv.duration - this.clock);
	}

	private advance(): void {
		const now = performance.now();
		// Hold the clock until a lazy decoder has loaded, so playback starts at the first frame
		if (!this.paused && this.ready && !this.ended && !(this.shown < 0 && this.decoderLoading)) {
			this.clock += (now - this.stamp) / 1000;
			// Follow the audio clock when it drifts
			if (this.el && !this.el.paused && !this.el.ended && this.el.currentTime > 0 &&
				Math.abs(this.el.currentTime - this.clock) > 0.25)
				this.clock = this.el.currentTime;
			if (this.clock > this.flv.duration) this.clock = this.flv.duration;
		}
		this.stamp = now;
	}

	protected tick(): void {
		if (this.closed || this.ended) return;
		this.applyVolume();
		this.advance();
		this.runScripts(this.clock);
		if (this.closed) return;
		this.decodeTo(this.clock);
		if (this.audioHeld && !this.decoderLoading) {
			this.audioHeld = false;
			this.stamp = performance.now();
			this.startElement();
		}
		if (!this.streaming && !this.paused && !this.closed && this.clock >= this.flv.duration) {
			this.ended = true;
			this.runScripts(Infinity);
			if (!this.closed) this.host.onEnded();
		}
	}

	private decodeTo(t: number): void {
		if (!this.dec) return;
		const v = this.flv.video;
		let ok = false;
		while (this.idx + 1 < v.length && v[this.idx + 1].time <= t) {
			if (this.dec.decode(v[++this.idx].data)) {
				ok = true;
				this.decodedFrames++;
			}
		}
		// Packets queued while a lazy decoder loaded are replayed once it is ready
		if (!ok && this.idx > this.shown && (<any> this.dec).ready)
			ok = true;
		if (!ok) return;
		this.shown = this.idx;
		if (!this.image) {
			const d: any = this.dec;
			if (this.flv.cropW || this.flv.cropH) {
				d.width -= this.flv.cropW;
				d.height -= this.flv.cropH;
			}
			this.width = d.width;
			this.height = d.height;
			this.image = createVideoImage(this.width, this.height, d.hasAlpha);
		}
		if (this.dec.width !== this.width || this.dec.height !== this.height) {
			this.width = this.dec.width;
			this.height = this.dec.height;
			this.image = createVideoImage(this.width, this.height, this.dec.hasAlpha);
		}
		this.dec.toRGBA(this.image.getDataInternal(true));
		this.image.invalidateGPU();
		this.host.onFrame();
	}

	public pause(): void {
		this.advance();
		super.pause();
	}

	public resume(): void {
		this.stamp = performance.now();
		super.resume();
	}

	// Seeks to the nearest keyframe
	public seek(t: number): number {
		const v = this.flv.video;
		let k = -1;
		for (let i = 0; i < v.length; i++) {
			if (!v[i].key) continue;
			if (k < 0 || Math.abs(v[i].time - t) < Math.abs(v[k].time - t)) k = i;
			if (v[i].time >= t) break;
		}
		if (k < 0 && v.length) k = 0;
		this.clock = k >= 0 ? v[k].time : Math.max(0, Math.min(t, this.flv.duration));
		this.stamp = performance.now();
		this.ended = false;
		this.skipScripts(this.clock);
		if (this.el) {
			this.el.currentTime = this.clock;
			this.startElement();
		}
		if (k >= 0) {
			this.idx = k - 1;
			this.decodeTo(this.clock);
		}
		return this.clock;
	}

	public close(): void {
		if (this.dec && this.dec.dispose) this.dec.dispose();
		this.dec = null;
		super.close();
	}
}

const MAX_QUEUE = 8;

function hex(v: number): string {
	return (v < 16 ? '0' : '') + v.toString(16);
}

// WebCodecs config from the AVCDecoderConfigurationRecord
export function avcConfig(flv: FLVDemuxer, c: Uint8Array = null): any {
	if (!c) c = flv.video.length && flv.video[0].avcConfig ? flv.video[0].avcConfig : flv.avcConfig;
	return {
		codec: 'avc1.' + hex(c[1]) + hex(c[2]) + hex(c[3]),
		description: c,
		optimizeForLatency: true
	};
}

export function webCodecsAvailable(): boolean {
	const w: any = window;
	return typeof w.VideoDecoder === 'function' && typeof w.EncodedVideoChunk === 'function' &&
		typeof w.VideoDecoder.isConfigSupported === 'function';
}

// Resolves true when the browser can decode this FLV's H.264 with WebCodecs
export function webCodecsSupports(flv: FLVDemuxer): Promise<boolean> {
	if (!webCodecsAvailable() || !flv.avcConfig || flv.avcConfig.length < 4)
		return Promise.resolve(false);
	try {
		return (<any> window).VideoDecoder.isConfigSupported(avcConfig(flv)).then(
			(r: any) => !!(r && r.supported), () => false);
	} catch (e) {
		return Promise.resolve(false);
	}
}

interface IQueuedFrame {
	frame: any;
	pts: number; // seconds
}

// H.264 FLV playback through the browser's WebCodecs VideoDecoder
export class WebCodecsMediaPlayer extends MediaBase implements IMediaPlayer {
	public streaming: boolean = false;
	private dec: any;
	private cfg: any;
	private queue: IQueuedFrame[] = [];
	private fed: number = 0;
	private serial: number = 0;
	private clock: number = 0;
	private stamp: number = 0;
	private ended: boolean = false;
	private flushed: boolean = false;
	private flushing: boolean = false;
	private end: number = 0;
	private showFirst: boolean = false;
	private ctx: CanvasRenderingContext2D = null;
	private failed: boolean = false;
	private reconfiguring: boolean = false;

	constructor(host: IMediaHost) {
		super(host);
	}

	public load(flv: FLVDemuxer, size: number, streaming: boolean = false): void {
		this.flv = flv;
		this.streaming = streaming;
		this.bytesLoaded = this.bytesTotal = size;
		this.videoCodec = 7;
		if (flv.audioCodec >= 0) this.audioCodec = flv.audioCodec;
		this.fps = flv.duration > 0 ? flv.video.length / flv.duration : 0;
		this.cfg = avcConfig(flv);
		if (!streaming) {
			const blob = extractAudio(flv);
			if (blob) {
				this.setup(new Audio());
				this.url = URL.createObjectURL(blob);
				this.el.src = this.url;
			}
		}
		try {
			this.openDecoder();
		} catch (e) {
			console.warn('[NetStream] WebCodecs', e);
			setTimeout(() => this.onDecoderError(e, this.serial), 0);
			return;
		}
		setTimeout(() => {
			if (this.closed) return;
			this.ready = true;
			this.stamp = performance.now();
			this.host.onReady();
			if (this.closed) return;
			this.startElement();
			this.startTimer();
			this.tick();
		}, 0);
	}

	private openDecoder(): void {
		// Callbacks read the current serial so frames decoded after a seek are kept
		this.dec = new (<any> window).VideoDecoder({
			output: (frame: any) => this.onOutput(frame, this.serial),
			error: (e: any) => this.onDecoderError(e, this.serial)
		});
		this.dec.configure(this.cfg);
	}

	private onDecoderError(e: any, serial: number): void {
		if (this.closed || serial !== this.serial || this.failed) return;
		this.failed = true;
		console.warn('[NetStream] H.264 decode error', e);
		clearInterval(this.timer);
		this.timer = 0;
		if (this.el) this.el.pause();
		if (this.host.onFallback && this.host.onFallback()) return;
		if (this.closed) return;
		if (this.streaming && this.host.onCodecError) this.host.onCodecError();
		else this.host.onError();
	}

	private onOutput(frame: any, serial: number): void {
		if (this.closed || serial !== this.serial) {
			frame.close();
			return;
		}
		const pts = frame.timestamp / 1e6;
		// Keep the queue ordered by presentation time
		let i = this.queue.length;
		while (i > 0 && this.queue[i - 1].pts > pts + 1e-6) i--;
		this.queue.splice(i, 0, { frame: frame, pts: pts });
		const dur = frame.duration ? frame.duration / 1e6 : 0;
		if (pts + dur > this.end) this.end = pts + dur;
		this.present();
	}

	public get time(): number {
		return Math.round(this.clock * 1000) / 1000;
	}

	public get duration(): number {
		return Math.max(this.flv.duration, this.end);
	}

	public get buffered(): number {
		if (this.streaming) {
			const v = this.flv.video;
			const last = v.length ? v[v.length - 1].time : 0;
			return Math.max(0, last - this.clock);
		}
		return Math.max(0, this.duration - this.clock);
	}

	private advance(): void {
		const now = performance.now();
		if (!this.paused && this.ready && !this.ended) {
			this.clock += (now - this.stamp) / 1000;
			// Follow the audio clock when it drifts, but never run time backwards
			if (this.el && !this.el.paused && !this.el.ended && this.el.currentTime > 0) {
				const a = this.el.currentTime;
				if (a > this.clock + 0.25) this.clock = a;
				else if (a < this.clock - 0.25) this.clock = Math.max(a, this.clock - (now - this.stamp) / 1000);
			}
			const d = this.duration;
			if (!this.streaming && this.allFed() && this.clock > d) this.clock = d;
			if (this.streaming && !this.allFed() && this.clock > this.fedTime()) this.clock = this.fedTime();
		}
		this.stamp = now;
	}

	private fedTime(): number {
		const v = this.flv.video;
		return v.length ? v[v.length - 1].time + 0.1 : 0;
	}

	private allFed(): boolean {
		return this.fed >= this.flv.video.length;
	}

	protected tick(): void {
		if (this.closed || this.ended || this.failed) return;
		this.applyVolume();
		this.advance();
		this.runScripts(this.clock);
		if (this.closed || this.failed) return;
		this.feed();
		this.present();
		if (this.closed || this.streaming || this.paused || this.ended) return;
		if (this.clock >= this.duration && this.allFed() && this.flushed && !this.queue.length) {
			this.ended = true;
			this.runScripts(Infinity);
			if (!this.closed) this.host.onEnded();
		}
	}

	// Drain the previous segment before applying a new AVC sequence header
	private reconfigure(c: Uint8Array): void {
		const serial = this.serial;
		const dec = this.dec;
		this.reconfiguring = true;
		const fail = (e: any) => {
			if (this.closed || serial !== this.serial) return;
			this.reconfiguring = false;
			this.onDecoderError(e, serial);
		};
		try {
			dec.flush().then(() => {
				if (this.closed || this.failed || serial !== this.serial) return;
				this.reconfiguring = false;
				try {
					this.cfg = avcConfig(this.flv, c);
					dec.configure(this.cfg);
				} catch (e) {
					fail(e);
					return;
				}
				if (this.ready) this.feed();
			}, fail);
		} catch (e) {
			fail(e);
		}
	}

	// Feed packets in decode order, keeping a small output queue
	private feed(): void {
		if (!this.dec || this.failed || this.reconfiguring) return;
		const v = this.flv.video;
		const Chunk = (<any> window).EncodedVideoChunk;
		while (this.fed < v.length && this.queue.length < MAX_QUEUE && this.dec.decodeQueueSize < MAX_QUEUE) {
			const tag = v[this.fed];
			if (tag.time > this.clock + 1 && this.queue.length > 1) break;
			if (tag.key && tag.data.length && tag.avcConfig && tag.avcConfig !== this.cfg.description) {
				this.reconfigure(tag.avcConfig);
				return;
			}
			this.fed++;
			if (!tag.data.length) continue;
			try {
				this.dec.decode(new Chunk({
					type: tag.key ? 'key' : 'delta',
					timestamp: Math.round((tag.time + tag.cts / 1000) * 1e6),
					data: tag.data
				}));
			} catch (e) {
				this.onDecoderError(e, this.serial);
				return;
			}
		}
		if (!this.streaming && this.allFed() && !this.flushed && !this.flushing && v.length) {
			this.flushing = true;
			const serial = this.serial;
			this.dec.flush().then(() => {
				if (serial !== this.serial) return;
				this.flushing = false;
				this.flushed = true;
				this.present();
			}, (e: any) => {
				if (serial === this.serial) this.flushing = false;
			});
		}
	}

	// Show the latest frame whose presentation time has been reached
	private present(): void {
		let pick = -1;
		for (let i = 0; i < this.queue.length; i++) {
			if (this.queue[i].pts <= this.clock + 1e-4) pick = i;
			else break;
		}
		if (pick < 0 && this.showFirst && this.queue.length) pick = 0;
		if (pick < 0) {
			// At the end, show whatever is left
			if (!this.streaming && this.flushed && this.clock >= this.flv.duration && this.queue.length)
				pick = this.queue.length - 1;
			else return;
		}
		this.showFirst = false;
		const item = this.queue[pick];
		for (let i = 0; i <= pick; i++)
			if (i !== pick) this.queue[i].frame.close();
		this.queue.splice(0, pick + 1);
		this.draw(item.frame);
		item.frame.close();
	}

	private draw(frame: any): void {
		const w = frame.displayWidth || frame.codedWidth;
		const h = frame.displayHeight || frame.codedHeight;
		if (!w || !h) return;
		if (!this.image || w !== this.width || h !== this.height || !this.ctx) {
			this.width = w;
			this.height = h;
			this.image = createVideoImage(w, h, false);
			const c = document.createElement('canvas');
			c.width = w;
			c.height = h;
			this.ctx = <any> c.getContext('2d', <any> { willReadFrequently: true });
		}
		try {
			this.ctx.drawImage(frame, 0, 0, w, h);
			this.image.getDataInternal(true).set(this.ctx.getImageData(0, 0, w, h).data);
		} catch (e) {
			console.warn('[NetStream] cannot read video frame', e);
			return;
		}
		this.image.invalidateGPU();
		this.decodedFrames++;
		this.host.onFrame();
	}

	private dropQueue(): void {
		for (let i = 0; i < this.queue.length; i++)
			this.queue[i].frame.close();
		this.queue = [];
	}

	public pause(): void {
		this.advance();
		super.pause();
	}

	public resume(): void {
		this.stamp = performance.now();
		super.resume();
	}

	// Seeks to the nearest keyframe
	public seek(t: number): number {
		const v = this.flv.video;
		let k = -1;
		for (let i = 0; i < v.length; i++) {
			if (!v[i].key) continue;
			if (k < 0 || Math.abs(v[i].time - t) < Math.abs(v[k].time - t)) k = i;
			if (v[i].time >= t) break;
		}
		if (k < 0 && v.length) k = 0;
		this.clock = k >= 0 ? v[k].time : Math.max(0, Math.min(t, this.flv.duration));
		this.stamp = performance.now();
		this.ended = false;
		this.skipScripts(this.clock);
		if (this.el) {
			this.el.currentTime = this.clock;
			this.startElement();
		}
		this.dropQueue();
		this.flushed = false;
		this.flushing = false;
		this.failed = false;
		this.reconfiguring = false;
		this.fed = k >= 0 ? k : v.length;
		if (k >= 0 && v[k].avcConfig)
			this.cfg = avcConfig(this.flv, v[k].avcConfig);
		// Drop pending output and start again from the keyframe
		this.serial++;
		try {
			if (this.dec && this.dec.state !== 'closed') {
				this.dec.reset();
				this.dec.configure(this.cfg);
			} else {
				this.openDecoder();
			}
		} catch (e) {
			this.onDecoderError(e, this.serial);
		}
		this.showFirst = true;
		this.feed();
		return this.clock;
	}

	public close(): void {
		this.dropQueue();
		if (this.dec) {
			try {
				if (this.dec.state !== 'closed') this.dec.close();
			} catch (e) { /* already closed */ }
			this.dec = null;
		}
		this.ctx = null;
		super.close();
	}
}

export function createMSEPlayer(host: IMediaHost, flv: FLVDemuxer, size: number): IMediaPlayer {
	let r = flv.audioCodec === 10 || !flv.audio.length ? remuxFLV(flv) : null;
	let side: Blob = null;
	if (!r || (!HTMLMediaPlayer.supports(r) && flv.audio.length)) {
		// Play audio outside MediaSource when it cannot be muxed
		side = extractAudio(flv);
		const audio = flv.audio;
		flv.audio = [];
		r = remuxFLV(flv);
		flv.audio = audio;
	}
	if (!HTMLMediaPlayer.supports(r)) return null;
	const p = new HTMLMediaPlayer(host);
	p.loadFLV(flv, r, size, side);
	return p;
}

// Picks a player for an FLV; H.264 prefers WebCodecs and falls back to MediaSource
export function createFLVPlayer(
	host: IMediaHost, flv: FLVDemuxer, size: number, done: (p: IMediaPlayer) => void, streaming: boolean = false
): void {
	if (flv.videoCodec === 7) {
		if (!flv.avcConfig || (!flv.video.length && !streaming)) {
			done(null);
			return;
		}
		webCodecsSupports(flv).then((ok: boolean) => {
			if (ok) {
				const p = new WebCodecsMediaPlayer(host);
				p.load(flv, size, streaming);
				done(p);
				return;
			}
			// appendBytes cannot use the MediaSource remux path
			if (streaming) {
				console.warn('[NetStream] H.264 appendBytes requires WebCodecs VideoDecoder support');
				done(null);
				if (host.onCodecError) host.onCodecError();
				else host.onError();
				return;
			}
			let p: IMediaPlayer = null;
			try {
				p = createMSEPlayer(host, flv, size);
			} catch (e) {
				console.warn('[NetStream]', e);
			}
			done(p);
		});
		return;
	}
	const p = new SoftwareMediaPlayer(host);
	p.load(flv, size, streaming);
	done(p);
}
