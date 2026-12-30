import { axCoerceString, axIsCallable, Errors, Multiname, NamespaceType } from '@awayfl/avm2';
import { BitmapImage2D } from '@awayjs/stage';
import { activeVideoStreams, matchRedirect } from '@awayfl/swf-loader';
import { EventDispatcher } from '../events/EventDispatcher';
import { SecurityDomain } from '../SecurityDomain';
import { SoundTransform } from '../media/SoundTransform';
import { NetConnection, NOT_CONNECTED, dispatchNetStatus } from './NetConnection';
import { URLLoader } from './URLLoader';
import { AMFDate } from '../media/video/AMF0Reader';
import { FLVDemuxer, IFLVScript, isFLV } from '../media/video/FLVDemuxer';
import { createFLVPlayer, createMSEPlayer, HTMLMediaPlayer, IMediaHost, IMediaPlayer,
	WebCodecsMediaPlayer } from '../media/video/MediaPlayer';

const NATIVE_EXT = /\.(mp4|m4v|m4a|mov|f4v|f4a|3gp|3g2|webm|ogv|ogg|mp3|aac)$/i;

function toAS(sec: SecurityDomain, v: any): any {
	if (v === null || typeof v !== 'object')
		return v;
	if (v instanceof AMFDate)
		return sec.AXDate.axConstruct([v.time]);
	if (Array.isArray(v)) {
		const list: any[] = [];
		for (let i = 0; i < v.length; i++)
			list.push(toAS(sec, v[i]));
		return sec.createArrayUnsafe(list);
	}
	const o = sec.createObject();
	const keys = Object.keys(v);
	for (let i = 0; i < keys.length; i++)
		o.axSetPublicProperty(keys[i], toAS(sec, v[keys[i]]));
	return o;
}

export class NetStream extends EventDispatcher {
	static classInitializer: any = null;
	static forceNativeConstructor: boolean = true;
	static forceNativeMethods: boolean = true;

	private _nc: NetConnection;
	private _client: any;
	private _player: IMediaPlayer;
	private _xhr: XMLHttpRequest;
	private _gen: number;
	private _url: string;
	private _paused: boolean;
	private _stopped: boolean;
	private _bufferTime: number;
	private _volume: number;
	private _pan: number;
	private _muted: boolean;
	private _meta: any;
	private _opts: any;
	private _views: { _updateFrame(image: BitmapImage2D): void }[];
	private _append: FLVDemuxer;
	private _appended: number;
	private _appendPending: boolean;
	private _appendEnded: boolean;

	constructor(connection: NetConnection, _peerID: string = 'connectToFMS') {
		super();
		if (!connection)
			this.sec.throwError('TypeError', Errors.NullPointerError, 'connection');
		if (!connection.connected)
			this.sec.throwError('ArgumentError', NOT_CONNECTED);
		this._nc = connection;
		this._client = this;
		this._player = null;
		this._xhr = null;
		this._gen = 0;
		this._url = null;
		this._paused = false;
		this._stopped = false;
		this._bufferTime = 0;
		this._volume = 1;
		this._pan = 0;
		this._muted = false;
		this._meta = null;
		this._opts = {};
		this._views = [];
		this._append = null;
		this._appended = 0;
		this._appendPending = false;
		this._appendEnded = false;
		connection._streams.push(this);
	}

	private _status(code: string, level: string = 'status', description: string = null): void {
		dispatchNetStatus(this, 'NetStream.' + code, level, description);
	}

	public _addView(view: any): void {
		if (this._views.indexOf(view) < 0)
			this._views.push(view);
		if (this._player && this._player.image)
			view._updateFrame(this._player.image);
	}

	public _removeView(view: any): void {
		const i = this._views.indexOf(view);
		if (i >= 0)
			this._views.splice(i, 1);
	}

	private _release(): void {
		this._gen++;
		const i = activeVideoStreams.indexOf(this);
		if (i >= 0) activeVideoStreams.splice(i, 1);
		if (this._xhr) {
			this._xhr.onload = this._xhr.onerror = this._xhr.onprogress = null;
			this._xhr.abort();
			this._xhr = null;
		}
		if (this._player)
			this._player.close();
		this._player = null;
		this._append = null;
		this._appended = 0;
		this._appendPending = false;
		this._appendEnded = false;
		this._meta = null;
		this._stopped = false;
	}

	private _host(): IMediaHost {
		const gen = this._gen;
		const live = () => gen === this._gen;
		return {
			onReady: () => {
				if (!live()) return;
				if (!this._append) this._status('Play.Start');
				if (!live()) return;
				const p = this._player;
				if (p.flv) {
					p.startScripts();
				} else {
					this._meta = toAS(<SecurityDomain> this.sec, {
						duration: p.duration, width: p.width, height: p.height, videocodecid: 'avc1'
					});
					this._call('onMetaData', [this._meta]);
				}
				if (live()) this._status('Buffer.Full');
				if (live() && !this._append) this._status('Buffer.Flush');
			},
			onError: () => {
				if (live()) this._fail();
			},
			onFallback: () => {
				if (!live()) return false;
				const old = this._player;
				// MediaSource remuxing needs the complete stream
				if (!(old instanceof WebCodecsMediaPlayer) || old.streaming) return false;
				const next = this._host();
				let p: IMediaPlayer = null;
				const fallback: IMediaHost = {
					onReady: () => {
						if (this._player !== p) return;
						if (!old.ready) next.onReady();
					},
					onError: () => {
						if (this._player === p) next.onError();
					},
					onEnded: next.onEnded,
					onFrame: next.onFrame,
					onScript: next.onScript
				};
				try {
					p = createMSEPlayer(fallback, old.flv, old.bytesTotal);
				} catch (e) {
					console.warn('[NetStream]', e);
				}
				if (!p) return false;
				(<HTMLMediaPlayer> p).continueFrom(old);
				old.close();
				this._use(p);
				return true;
			},
			onCodecError: () => {
				if (!live()) return;
				this._release();
				this._status('Play.Failed', 'error', 'H.264 video cannot be decoded for this stream');
			},
			onEnded: () => {
				if (!live()) return;
				this._stopped = true;
				this._status('Play.Stop');
				if (live() && this._stopped && !this._player.flv)
					this._call('onPlayStatus', [toAS(<SecurityDomain> this.sec, { code: 'NetStream.Play.Complete', level: 'status' })]);
				if (live() && this._stopped) this._status('Buffer.Empty');
			},
			onFrame: () => {
				if (!live()) return;
				for (let i = 0; i < this._views.length; i++)
					this._views[i]._updateFrame(this._player.image);
			},
			onScript: (s: IFLVScript) => {
				if (!live()) return;
				const args: any[] = [];
				for (let i = 0; i < s.args.length; i++)
					args.push(toAS(<SecurityDomain> this.sec, s.args[i]));
				if (s.name === 'onMetaData')
					this._meta = args[0];
				this._call(s.name, args);
			}
		};
	}

	private _call(name: string, args: any[]): void {
		const sec = <SecurityDomain> this.sec;
		const client = this._client;
		let error: any = null;
		try {
			const fn = client.axHasPublicProperty(name) ? client.axGetPublicProperty(name) : null;
			if (fn && axIsCallable(fn))
				fn.axApply(client, args);
			else
				error = sec.createError('ReferenceError', Errors.ReadSealedError, name, 'Object');
		} catch (e) {
			error = e || true;
			if (!e || !e.axClass) console.error('[NetStream] ' + name, e);
		}
		if (error && this.hasEventListener('asyncError')) {
			try {
				this.dispatchEvent(new sec.flash.events.AsyncErrorEvent('asyncError', false, false,
					'Error #2095: flash.net.NetStream was unable to invoke callback ' + name + '.', error && error.axClass ? error : null));
			} catch (e) {
				console.error('[NetStream] asyncError', e);
			}
		}
	}

	private _fail(): void {
		this._release();
		this._status('Play.StreamNotFound', 'error');
	}

	private _use(p: IMediaPlayer): void {
		this._player = p;
		p.setVolume(this._muted ? 0 : this._volume);
		if (this._paused)
			p.pause();
	}

	play(...args: any[]): void {
		this._release();
		this._paused = false;
		const gen = this._gen;
		if (args[0] === false)
			return;
		activeVideoStreams.push(this);
		if (args[0] == null) {
			// Data generation mode
			this._url = null;
			this._append = new FLVDemuxer();
			return;
		}
		let url = this._url = String(args[0]);
		const redirect: any = matchRedirect(url, URLLoader.redirectRules);
		if (redirect) {
			if (redirect.supressLoad) {
				setTimeout(() => gen === this._gen && this._fail(), 0);
				return;
			}
			url = redirect.url;
		}
		const host = this._host();
		const native = () => {
			const p = new HTMLMediaPlayer(host);
			this._use(p);
			p.load(url);
		};
		if (NATIVE_EXT.test(url.replace(/[?#].*$/, ''))) {
			native();
			return;
		}
		const xhr = this._xhr = new XMLHttpRequest();
		xhr.open('GET', url);
		xhr.responseType = 'arraybuffer';
		xhr.onerror = () => host.onError();
		xhr.onload = () => {
			if (gen !== this._gen) return;
			this._xhr = null;
			const data = new Uint8Array(xhr.response || new ArrayBuffer(0));
			if (xhr.status >= 400 || !data.length) {
				this._fail();
				return;
			}
			if (!isFLV(data)) {
				native();
				return;
			}
			const flv = new FLVDemuxer();
			flv.push(data);
			try {
				createFLVPlayer(host, flv, data.length, (p: IMediaPlayer) => {
					if (gen !== this._gen) {
						if (p) p.close();
						return;
					}
					if (p) this._use(p);
					else this._fail();
				});
			} catch (e) {
				console.warn('[NetStream]', e);
				this._fail();
			}
		};
		xhr.send();
	}

	play2(param: any): void {
		if (!param)
			this.sec.throwError('TypeError', Errors.NullPointerError, 'param');
		this.play(param.axGetPublicProperty('streamName'));
	}

	close(): void {
		this._release();
		this._url = null;
		this._paused = false;
	}

	dispose(): void {
		this.close();
		const i = this._nc._streams.indexOf(this);
		if (i >= 0)
			this._nc._streams.splice(i, 1);
	}

	pause(): void {
		if (this._paused) return;
		this._paused = true;
		if (this._player) this._player.pause();
		this._status('Pause.Notify', 'status', 'Pausing');
	}

	resume(): void {
		if (!this._paused) return;
		this._paused = false;
		if (this._player) this._player.resume();
		this._status('Unpause.Notify', 'status', 'Unpausing');
	}

	togglePause(): void {
		if (this._paused) this.resume();
		else this.pause();
	}

	seek(offset: number): void {
		offset = Math.max(0, +offset || 0);
		const pending = this._player instanceof HTMLMediaPlayer && this._player.pendingFallback;
		if (!this._player || (!this._player.ready && !pending)) return;
		const gen = this._gen;
		this._status('SeekStart.Notify', 'status', 'Start Seeking ' + Math.round(offset * 1000));
		if (gen !== this._gen) return;
		const wasStopped = this._stopped;
		this._stopped = false;
		this._player.seek(offset);
		if (wasStopped && !this._paused) this._player.resume();
		this._status('Seek.Notify');
		if (gen === this._gen) this._status('Buffer.Full');
		if (gen === this._gen) this._status('Seek.Complete', 'status', 'Seek Complete -1');
		if (gen === this._gen && !this._append) this._status('Buffer.Flush');
	}

	step(frames: number): void {
		if (this._player && this._paused)
			this._player.seek(this._player.time + frames / (this._player.fps || 30));
	}

	appendBytes(bytes: any): void {
		if (!bytes)
			this.sec.throwError('TypeError', Errors.NullPointerError, 'bytes');
		if (!this._append) return;
		const raw = bytes.bytes;
		const data = raw instanceof Uint8Array ? raw.slice(0, bytes.length) : new Uint8Array(raw, 0, bytes.length).slice();
		this._append.push(data);
		this._appended += data.length;
		this._startAppend();
		if (this._player)
			this._player.bytesLoaded = this._player.bytesTotal = this._appended;
	}

	private _startAppend(): void {
		const flv = this._append;
		if (!flv || this._player || this._appendPending)
			return;
		if (!flv.video.length && !flv.audio.length)
			return;
		// Wait for the H.264 configuration before choosing a player
		if (flv.videoCodec === 7 && !flv.avcConfig && !this._appendEnded)
			return;
		const gen = this._gen;
		this._appendPending = true;
		createFLVPlayer(this._host(), flv, this._appended, (p: IMediaPlayer) => {
			if (gen !== this._gen) {
				if (p) p.close();
				return;
			}
			this._appendPending = false;
			if (!p) return;
			this._use(p);
			if (this._appendEnded) (<any> p).streaming = false;
			p.bytesLoaded = p.bytesTotal = this._appended;
		}, true);
	}

	appendBytesAction(action: string): void {
		action = axCoerceString(action);
		if (action !== 'resetBegin' && action !== 'resetSeek' && action !== 'endSequence')
			this.sec.throwError('ArgumentError', Errors.InvalidEnumError, 'netStreamAppendBytesAction');
		if (!this._append) return;
		if (action === 'endSequence') {
			this._appendEnded = true;
			if (this._player) (<any> this._player).streaming = false;
			else this._startAppend();
			return;
		}
		const paused = this._paused;
		this._release();
		this._paused = paused;
		this._append = new FLVDemuxer();
		activeVideoStreams.push(this);
	}

	get time(): number { return this._player ? this._player.time : 0; }
	get bytesLoaded(): number { return this._player ? this._player.bytesLoaded : 0; }
	get bytesTotal(): number { return this._player ? this._player.bytesTotal : 0; }
	get bufferLength(): number { return this._player && !this._stopped ? this._player.buffered : 0; }
	get bufferTime(): number { return this._bufferTime; }
	set bufferTime(v: number) { this._bufferTime = Math.max(0, +v || 0); }
	get currentFPS(): number { return this._player && !this._paused && !this._stopped ? this._player.fps : 0; }
	get decodedFrames(): number { return this._player ? this._player.decodedFrames : 0; }
	get videoCodec(): number { return this._player ? this._player.videoCodec : 0; }
	get audioCodec(): number { return this._player ? this._player.audioCodec : 0x80; }
	get liveDelay(): number { return 0; }
	get backBufferLength(): number { return 0; }

	get soundTransform(): SoundTransform {
		return new (<SecurityDomain> this.sec).flash.media.SoundTransform(this._volume, this._pan);
	}

	set soundTransform(v: SoundTransform) {
		if (!v)
			this.sec.throwError('TypeError', Errors.NullPointerError, 'sndTransform');
		this._volume = v.volume;
		this._pan = v.pan;
		if (this._player) this._player.setVolume(this._muted ? 0 : this._volume);
	}

	receiveAudio(flag: boolean): void {
		this._muted = !flag;
		if (this._player) this._player.setVolume(this._muted ? 0 : this._volume);
	}

	get client(): any { return this._client; }
	set client(v: any) {
		if (v == null || typeof v !== 'object' && typeof v !== 'function')
			this.sec.throwError('TypeError', Errors.InvalidParamError);
		this._client = v;
	}

	get info(): any {
		const p = this._player, f = p && p.flv;
		const buf = this.bufferLength;
		const cls = this.sec.system.getClass(Multiname.FromFQNString('flash.net.NetStreamInfo', NamespaceType.Public));
		return cls.axConstruct([0, this.bytesLoaded, 0, 0, f ? f.audioBytes : 0, 0, f ? f.videoBytes : 0, 0,
			f ? f.dataBytes : 0, 0, 0, 0, 0, 0, buf, buf, buf, 0, 0, 0, this._meta, null, this._url, this._url, false]);
	}

	get objectEncoding(): number { return this._nc.objectEncoding; }
	get multicastInfo(): any { return null; }
	get farID(): string { return ''; }
	get nearNonce(): string { return this._nc.nearNonce; }
	get farNonce(): string { return this._nc.farNonce; }
	get peerStreams(): any { return this.sec.createArrayUnsafe([]); }
	onPeerConnect(): boolean { return true; }

	private _opt(k: string, d: any): any {
		return this._opts.hasOwnProperty(k) ? this._opts[k] : d;
	}

	attach(): void {}
	attachAudio(): void {}
	attachCamera(): void {}
	send(): void {}
	receiveVideo(): void {}
	receiveVideoFPS(): void {}
	publish(): void {}
	get maxPauseBufferTime() { return this._opt('maxPauseBufferTime', 0); }
	set maxPauseBufferTime(v) { this._opts['maxPauseBufferTime'] = v; }
	get backBufferTime() { return this._opt('backBufferTime', 0); }
	set backBufferTime(v) { this._opts['backBufferTime'] = v; }
	get bufferTimeMax() { return this._opt('bufferTimeMax', 0); }
	set bufferTimeMax(v) { this._opts['bufferTimeMax'] = v; }
	get multicastPushNeighborLimit() { return this._opt('multicastPushNeighborLimit', 0); }
	set multicastPushNeighborLimit(v) { this._opts['multicastPushNeighborLimit'] = v; }
	get multicastWindowDuration() { return this._opt('multicastWindowDuration', 0); }
	set multicastWindowDuration(v) { this._opts['multicastWindowDuration'] = v; }
	get multicastRelayMarginDuration() { return this._opt('multicastRelayMarginDuration', 0); }
	set multicastRelayMarginDuration(v) { this._opts['multicastRelayMarginDuration'] = v; }
	get multicastAvailabilityUpdatePeriod() { return this._opt('multicastAvailabilityUpdatePeriod', 0); }
	set multicastAvailabilityUpdatePeriod(v) { this._opts['multicastAvailabilityUpdatePeriod'] = v; }
	get multicastFetchPeriod() { return this._opt('multicastFetchPeriod', 0); }
	set multicastFetchPeriod(v) { this._opts['multicastFetchPeriod'] = v; }
	get inBufferSeek() { return this._opt('inBufferSeek', false); }
	set inBufferSeek(v) { this._opts['inBufferSeek'] = v; }
	get checkPolicyFile() { return this._opt('checkPolicyFile', false); }
	set checkPolicyFile(v) { this._opts['checkPolicyFile'] = v; }
	get multicastAvailabilitySendToAll() { return this._opt('multicastAvailabilitySendToAll', false); }
	set multicastAvailabilitySendToAll(v) { this._opts['multicastAvailabilitySendToAll'] = v; }
	get audioSampleAccess() { return this._opt('audioSampleAccess', false); }
	set audioSampleAccess(v) { this._opts['audioSampleAccess'] = v; }
	get videoSampleAccess() { return this._opt('videoSampleAccess', false); }
	set videoSampleAccess(v) { this._opts['videoSampleAccess'] = v; }
	get useHardwareDecoder() { return this._opt('useHardwareDecoder', false); }
	set useHardwareDecoder(v) { this._opts['useHardwareDecoder'] = v; }
	get useJitterBuffer() { return this._opt('useJitterBuffer', false); }
	set useJitterBuffer(v) { this._opts['useJitterBuffer'] = v; }
	get audioReliable() { return this._opt('audioReliable', true); }
	set audioReliable(v) { this._opts['audioReliable'] = v; }
	get videoReliable() { return this._opt('videoReliable', true); }
	set videoReliable(v) { this._opts['videoReliable'] = v; }
	get dataReliable() { return this._opt('dataReliable', true); }
	set dataReliable(v) { this._opts['dataReliable'] = v; }
	get videoStreamSettings() { return this._opt('videoStreamSettings', null); }
	set videoStreamSettings(v) { this._opts['videoStreamSettings'] = v; }

	invoke(): any { return undefined; }
	invokeWithArgsArray(): any { return undefined; }
}
