
import { EventDispatcher } from '../events/EventDispatcher';
import { Event } from '../events/Event';
import { IOErrorEvent } from '../events/IOErrorEvent';
import { ProgressEvent } from '../events/ProgressEvent';
import { URLRequest } from '../net/URLRequest';
import { SoundLoaderContext } from './SoundLoaderContext';
import { SoundChannel } from './SoundChannel';
import { SoundTransform } from './SoundTransform';
import { ByteArray, Errors, Multiname, NamespaceType } from '@awayfl/avm2';
import { ID3Info } from './ID3Info';
import {
	AssetLibrary,
	LoaderContext,
	WaveAudio,
	WaveAudioParser,
	URLRequest as URLRequestAway,
	LoaderEvent,
	URLLoaderEvent,
	IAudioChannel
} from '@awayjs/core';

import { SecurityDomain } from '../SecurityDomain';
import { MIX_RATE, SoundData } from './audio/SoundData';
import { ID3_FIELDS, parseID3 } from './audio/ID3Parser';

const SAMPLE_DATA = 'sampleData';
// once an app uses extract(), embedded sounds are decoded ahead of time
let extractUsed = false;

function viewOf(bytes: ByteArray): DataView {
	const raw = bytes.getBytes();
	return new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
}

/**
 * Dispatched when data is received as a load operation progresses.
 * @eventType	flash.events.ProgressEvent.PROGRESS
 [Event(name="progress", type="flash.events.Progress [EventEvent")]

 * Dispatched when a load operation starts.
 * @eventType	flash.events.Event.OPEN
 [Event(name="open", type="flash.events. [EventEvent")]

 * Dispatched when an input/output error occurs that causes a load operation to fail.
 * @eventType	flash.events.IOErrorEvent.IO_ERROR
 [Event(name="ioError", type="flash.events.IOError [EventEvent")]

 * Dispatched by a Sound object when ID3 data is available for an MP3 sound.
 * @eventType	flash.events.Event.ID3
 [Event(name="id3", type="flash.events. [EventEvent")]

 * Dispatched when data has loaded successfully.
 * @eventType	flash.events.Event.COMPLETE
 [Event(name="complete", type="flash.events. [EventEvent")]

 * Dispatched when the runtime requests new audio data.
 * @eventType	flash.events.SampleDataEvent.SAMPLE_DATA
 [Event(name="sampleData", type="flash.events.SampleData [EventEvent")]

 * The Sound class lets you work with sound in an application. The Sound class
 * lets you create a Sound object, load and play an external MP3 file into that object,
 * close the sound stream, and access
 * data about the sound, such as information about the number of bytes in the stream and
 * ID3 metadata. More detailed control of the sound is performed through the sound source —
 * the SoundChannel or Microphone object for the sound — and through the properties
 * in the SoundTransform class that control the output of the sound to the computer's speakers.
 *
 *   <p class="- topic/p ">In Flash Player 10 and later and AIR 1.5 and later, you can also use this
 * class to work with sound that is generated dynamically.
 * In this case, the Sound object uses the function you assign to a
 * <codeph class="+ topic/ph pr-d/codeph ">sampleData</codeph> event handler to
 * poll for sound data. The sound is played as it is retrieved from a ByteArray object that
 * you populate with sound data. You can use
 * <codeph class="+ topic/ph pr-d/codeph ">Sound.extract()</codeph> to extract sound data from a
 * Sound object,
 * after which you can manipulate it before writing it back to the stream for playback.
 * </p><p class="- topic/p ">To control sounds that are embedded in a SWF file,
 * use the properties in the SoundMixer class.</p><p class="- topic/p ">
 * <b class="+ topic/ph hi-d/b ">Note</b>: The ActionScript 3.0 Sound API differs from ActionScript 2.0.
 * In ActionScript 3.0, you cannot take sound objects and arrange them in a hierarchy
 * to control their properties.</p><p class="- topic/p ">
 * When you use this class, consider the following security model:
 * </p><ul class="- topic/ul "><li class="- topic/li ">
 * Loading and playing a sound is not allowed if the calling file is in a network sandbox
 * and the sound file to be loaded is local.</li><li class="- topic/li ">
 * By default, loading and playing a sound is not allowed if the calling file is local and
 * tries to load and play a remote sound. A user must grant explicit permission to allow this type of access.
 * </li><li class="- topic/li ">Certain operations dealing with sound are restricted. The data in a loaded sound cannot
 * be accessed by a file in a different domain unless you implement a cross-domain policy file.
 * Sound-related APIs that fall under this restriction are <codeph class="+ topic/ph pr-d/codeph ">Sound.id3</codeph>,
 * <codeph class="+ topic/ph pr-d/codeph ">SoundMixer.computeSpectrum()</codeph>,
 * <codeph class="+ topic/ph pr-d/codeph ">SoundMixer.bufferTime</codeph>,
 * and the <codeph class="+ topic/ph pr-d/codeph ">SoundTransform</codeph> class.</li></ul>
 * <p class="- topic/p ">However, in Adobe AIR, content in the
 *  <codeph class="+ topic/ph pr-d/codeph ">application</codeph> security sandbox (content
 * installed with the AIR application) are not restricted by these security limitations.</p>
 * <p class="- topic/p ">For more information related to security, see the Flash Player Developer Center Topic:
 * <xref href="http://www.adobe.com/go/devnet_security_en" scope="external" class="- topic/xref ">Security</xref>.</p>
 */

export class Sound extends EventDispatcher {
	private _adaptee: WaveAudio;
	private _data: SoundData;
	private _url: string;
	private _loadUrl: string;
	private _loading: boolean;
	private _pending: IPendingPlayCommand[];
	private _id3: ID3Info;
	private _extractPos: number;
	private _loadId: number;

	constructor (stream: URLRequest = null, context: SoundLoaderContext = null) {
		super();
		this._url = null;
		this._pending = [];
		this._extractPos = 0;
		this._loadId = 0;
		this._onLoaderCompleteDelegate = (event: LoaderEvent) => this.onLoaderComplete(event);
		this._onLoadErrorDelegate = (event: URLLoaderEvent) => this.onLoadError(event);
		if (stream) {
			this.loadWaveAudio(stream);
		}
	}

	private _dispatch(type: string): void {
		this.dispatchEvent(new (<SecurityDomain> this.sec).flash.events.Event(type));
	}

	private _dispatchProgress(): void {
		if (!this.hasEventListener(ProgressEvent.PROGRESS))
			return;
		const size = this.bytesTotal;
		this.dispatchEvent(new (<SecurityDomain> this.sec).flash.events.ProgressEvent(
			ProgressEvent.PROGRESS, false, false, size, size));
	}

	private _removeListeners(): void {
		AssetLibrary.removeEventListener(LoaderEvent.LOADER_COMPLETE, this._onLoaderCompleteDelegate);
		AssetLibrary.removeEventListener(URLLoaderEvent.LOAD_ERROR, this._onLoadErrorDelegate);
	}

	private loadWaveAudio(stream: URLRequest) {
		this._url = stream.url;
		this._loadUrl = this._url.replace(/\\/g, '/');
		this._loading = true;
		const id = ++this._loadId;
		this._removeListeners();
		AssetLibrary.addEventListener(LoaderEvent.LOADER_COMPLETE, this._onLoaderCompleteDelegate);
		AssetLibrary.addEventListener(URLLoaderEvent.LOAD_ERROR, this._onLoadErrorDelegate);
		setTimeout(() => {
			if (id == this._loadId && this._loading && this.hasEventListener(Event.OPEN))
				this._dispatch(Event.OPEN);
		}, 0);
		AssetLibrary.load(new URLRequestAway(this._url), new LoaderContext(), this._url, new WaveAudioParser());
	}

	private _onLoaderCompleteDelegate: (event: LoaderEvent) => void;

	private onLoaderComplete(event: LoaderEvent): void {
		if (event.url != this._loadUrl) {
			return;
		}
		this._removeListeners();
		const asset = event.content;
		if (!asset || !asset.isAsset(WaveAudio)) {
			this._failLoad();
			return;
		}
		const id = this._loadId;
		const data = SoundData.fromAsset(<WaveAudio> asset);
		// decode first so length and extract() work in the complete handler
		data.decode(() => {
			if (id != this._loadId)
				return;
			this._loading = false;
			this._setAsset(<WaveAudio> asset);
			this._dispatchProgress();
			if (this._readID3())
				this._dispatch(Event.ID3);
			this._startPending();
			this._dispatch(Event.COMPLETE);
		});
	}

	private _startPending(): void {
		const pending = this._pending;
		this._pending = [];
		for (let i = 0; i < pending.length; i++) {
			const p = pending[i];
			if (!p.sndChannel.cancelled)
				this._start(p.sndChannel, p.startTime, p.loops, p.sndChannel.pendingTransform);
		}
	}

	private _failLoad(): void {
		this._loading = false;
		this._pending = [];
		if (!this.hasEventListener(IOErrorEvent.IO_ERROR))
			return;
		this.dispatchEvent(new (<SecurityDomain> this.sec).flash.events.IOErrorEvent(
			IOErrorEvent.IO_ERROR, false, false, 'Error #2032: Stream Error. URL: ' + this._url, 2032));
	}

	private _onLoadErrorDelegate: (event: URLLoaderEvent) => void;

	private onLoadError(event: URLLoaderEvent): void {
		if (event.urlLoader && event.urlLoader.url && event.urlLoader.url != this._loadUrl)
			return;
		this._removeListeners();
		console.log('load error in Sound', event);
		this._failLoad();
	}

	private _setAsset(asset: WaveAudio): void {
		this._adaptee = asset;
		this._data = asset ? SoundData.fromAsset(asset) : null;
		this._extractPos = 0;
	}

	private _readID3(): boolean {
		const tags = parseID3(this._data.bytes);
		if (!tags)
			return false;
		const info: any = this.id3;
		for (const key in tags) {
			info.axSetPublicProperty(key, tags[key]);
			if (ID3_FIELDS[key])
				info[ID3_FIELDS[key]] = tags[key];
		}
		return true;
	}

	public get adaptee(): WaveAudio {
		return (<WaveAudio> this._adaptee);
	}

	public set adaptee(adaptee: WaveAudio) {
		this._setAsset(adaptee);
		if (extractUsed && this._data)
			this._data.decode();
	}

	public get bytesLoaded (): number {
		return this._data ? this._data.size : 0;
	}

	public get bytesTotal (): number {
		return this._data ? this._data.size : 0;
	}

	public get id3 (): ID3Info {
		if (!this._id3)
			this._id3 = new (<SecurityDomain> this.sec).flash.media.ID3Info();
		return this._id3;
	}

	public get isBuffering (): boolean {
		return !!this._loading;
	}

	public get isURLInaccessible (): boolean {
		return false;
	}

	public get length (): number {
		if (!this._data)
			return 0;
		if (!this._data.duration) {
			this._data.syncCache();
			if (!this._data.duration)
				return (this._adaptee.duration || 0) * 1000;
		}
		return this._data.duration * 1000;
	}

	public get url (): string {
		return this._url;
	}

	public close () {
		if (!this._loading)
			return;
		this._loadId++;
		this._loading = false;
		this._pending = [];
		this._removeListeners();
	}

	public extract (target: ByteArray, length: number, startPosition: number = -1): number {
		if (!target)
			this.sec.throwError('TypeError', Errors.NullPointerError, 'target');
		extractUsed = true;
		const data = this._data;
		if (!data)
			return 0;
		if (!data.syncCache()) {
			data.decode();
			return 0;
		}
		if (startPosition >= 0)
			this._extractPos = Math.floor(startPosition);
		const total = Math.floor(data.frames * MIX_RATE / data.rate);
		const count = Math.min(Math.floor(length) || 0, total - this._extractPos);
		if (count <= 0)
			return 0;
		const out = new Uint8Array(count * 8);
		const view = new DataView(out.buffer);
		const little = target.endian == 'littleEndian';
		for (let i = 0; i < count; i++) {
			const f = this._extractPos + i;
			view.setFloat32(i * 8, data.sample(data.left, f), little);
			view.setFloat32(i * 8 + 4, data.sample(data.right, f), little);
		}
		target.writeRawBytes(out);
		this._extractPos += count;
		return count;
	}

	public load (stream: URLRequest, context: SoundLoaderContext = null) {
		if (stream)
			this.loadWaveAudio(stream);
	}

	public loadCompressedDataFromByteArray (bytes: ByteArray, bytesLength: number) {
		if (!bytes)
			this.sec.throwError('TypeError', Errors.NullPointerError, 'bytes');
		if (this._adaptee || this._loading)
			return;
		bytesLength = bytesLength >>> 0;
		if (bytesLength > bytes.bytesAvailable)
			this.sec.throwError('ArgumentError', Errors.ArgumentSizeError);
		const pos = bytes.position;
		const copy = bytes.getBytes().slice(pos, pos + bytesLength);
		bytes.position = pos + bytesLength;
		this._setAsset(SoundData.fromBytes(copy));
		this._data.decode();
		this._dispatchProgress();
		if (this._readID3())
			this._dispatch(Event.ID3);
	}

	public loadPCMFromByteArray (
		bytes: ByteArray,
		samples: number,
		format: string = 'float',
		stereo: boolean = true,
		sampleRate: number = 44100) {
		if (!bytes)
			this.sec.throwError('TypeError', Errors.NullPointerError, 'bytes');
		if (this._adaptee || this._loading)
			return;
		if (format != 'float' && format != 'short')
			this.sec.throwError('ArgumentError', Errors.ParamTypeError, '', '');
		samples = samples >>> 0;
		const isFloat = format == 'float';
		const width = isFloat ? 4 : 2;
		const stride = width * (stereo ? 2 : 1);
		if (samples * stride > bytes.bytesAvailable)
			this.sec.throwError('Error', Errors.EOFError);
		if (!(sampleRate > 0))
			sampleRate = MIX_RATE;

		const view = viewOf(bytes);
		const little = bytes.endian == 'littleEndian';
		const left = new Float32Array(samples);
		const right = stereo ? new Float32Array(samples) : left;
		let pos = bytes.position;
		for (let i = 0; i < samples; i++, pos += stride) {
			if (isFloat) {
				left[i] = view.getFloat32(pos, little);
				if (stereo)
					right[i] = view.getFloat32(pos + 4, little);
			} else {
				left[i] = view.getInt16(pos, little) / 32768;
				if (stereo)
					right[i] = view.getInt16(pos + 2, little) / 32768;
			}
		}
		bytes.position = pos;
		// Flash reports the 16 bit size
		this._setAsset(SoundData.fromPCM(left, right, sampleRate, samples * (stereo ? 4 : 2)));
	}

	public play (startTime: number = 0, loops: number = 0, sndTransform: SoundTransform = null): SoundChannel {
		const channel: SoundChannel = new (<SecurityDomain> this.sec).flash.media.SoundChannel();
		if (!this.adaptee && !this._loading) {
			if (this.hasEventListener(SAMPLE_DATA)) {
				this._playStream(channel, sndTransform);
				return channel;
			}
			console.warn('[Sound#play]: no adaptee exists!');

			// return empty SoundChannel to prevent crash when adaptee is not exist
			return channel;
		}

		if (!this.adaptee && this._loading) {
			channel.initPending(sndTransform, startTime);
			this._pending.push({ startTime: startTime, loops: loops, sndChannel: channel });
			return channel;
		}

		this._start(channel, startTime, loops, sndTransform);
		return channel;
	}

	private _start(channel: SoundChannel, startTime: number, loops: number, sndTransform: SoundTransform): void {
		startTime = (isNaN(startTime) || startTime < 0) ? 0 : Math.floor(startTime);
		loops = isNaN(loops) ? 0 : loops < 1 ? 1 : Math.floor(loops);

		const audio: IAudioChannel = <any> this._adaptee.play(startTime / 1000, loops);

		if (!audio) {
			console.debug('[Sound] Sound channel missed, channel pool overflow for:', this._adaptee.id);
		}

		channel.init(audio, sndTransform, this._data);
	}

	private _playStream(channel: SoundChannel, sndTransform: SoundTransform): void {
		const cls: any = this.sec.system.getClass(
			Multiname.FromFQNString('flash.events.SampleDataEvent', NamespaceType.Public));
		const buffer: ByteArray = new (<SecurityDomain> this.sec).flash.utils.ByteArray();
		channel.initStream((position: number) => {
			buffer.position = 0;
			const event: any = cls.axConstruct([SAMPLE_DATA, false, false, position, buffer]);
			this.dispatchEvent(event);
			const data: ByteArray = event.axGetPublicProperty('data') || buffer;
			const count = data.position >> 2;
			const view = viewOf(data);
			const little = data.endian == 'littleEndian';
			const samples = new Float32Array(count);
			for (let i = 0; i < count; i++)
				samples[i] = view.getFloat32(i * 4, little);
			return samples;
		}, sndTransform);
	}

	/* internal */ stopAll (): void {
		this._adaptee.stop();
	}

}

interface IPendingPlayCommand {
	startTime: number,
	loops: number,
	sndChannel: SoundChannel
}
