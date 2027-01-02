import { EventDispatcher } from '../events/EventDispatcher';
import { SoundTransform } from './SoundTransform';
import { release } from '@awayfl/swf-loader';
import { SecurityDomain } from '../SecurityDomain';
import { Event } from '../events/Event';
import { EventBase, IAudioChannel } from '@awayjs/core';
import { ISoundSource, SoundMixer } from './SoundMixer';
import { BaseAudioChannel } from '@awayjs/core/dist/lib/managers/BaseAudioChannel';
import { AudioMixer, combine, IMixSource, MatrixRoute, mixInto } from './audio/AudioMixer';
import { MIX_RATE, SoundData } from './audio/SoundData';
import { SampleStream } from './audio/SampleStream';

const peakLeft = new Float32Array(1024);
const peakRight = new Float32Array(1024);

/**
 * Dispatched when a sound has finished playing.
 * @eventType	flash.events.Event.SOUND_COMPLETE
 * [Event(name="soundComplete", type="flash.events.Event")]
 *
 * The SoundChannel class controls a sound in an application. Every sound
 * is assigned to a sound channel, and the application can have multiple
 * sound channels that are mixed together.
 * The SoundChannel class contains a <codeph class="+ topic/ph pr-d/codeph ">stop()</codeph> method,
 * properties for monitoring the amplitude (volume) of the channel, and a property for assigning a
 * SoundTransform object to the channel.
 */
export class SoundChannel extends EventDispatcher implements ISoundSource, IMixSource {
	// for AVM1:
	public axCallPublicProperty(value1: any, value2: any): any {
		return null;
	}

	public axGetPublicProperty(value: any): any {
		return null;
	}

	public axSetPublicProperty(value: any, value2: any): any {
		return null;
	}

	public axHasPublicProperty(value: any): any {
		return null;
	}

	public axDeletePublicProperty(value: any): any {
		return null;
	}

	public axGetEnumerableKeys(): string[] {
		return [];
	}

	private _soundTransform: SoundTransform;
	private _channel: IAudioChannel;
	private _data: SoundData;
	private _stream: SampleStream;
	private _route: MatrixRoute;
	private _active: boolean;
	private _lastPosition: number;
	private _cancelled: boolean;
	public gains: number[];

	/* internal */ init (channel: IAudioChannel | null, transform: SoundTransform, data: SoundData = null) {
		this._channel = channel;
		this._data = data;

		if (!this._channel) {
			return;
		}

		(<any> channel)._mixOwned = true;
		if (channel.stopped)
			return;
		if (MatrixRoute.supports(channel))
			this._route = new MatrixRoute(channel);
		this._active = true;
		this._channel.addEventListener(BaseAudioChannel.COMPLETE, this.soundCompleteInternal.bind(this));
		this._channel.addEventListener(BaseAudioChannel.STOP, () => this._stopInternally());
		this._channel.addEventListener(BaseAudioChannel.ERROR, () => this._stopInternally());

		this.soundTransform = transform;

		SoundMixer._registerSoundSource(this);
		AudioMixer.add(this);
	}

	/* internal */ initStream(request: (position: number) => Float32Array, transform: SoundTransform) {
		this._stream = new SampleStream(request, () => this.soundCompleteInternal(null));
		this._active = true;
		this.soundTransform = transform;
		SoundMixer._registerSoundSource(this);
		AudioMixer.add(this);
		this._stream.start();
	}

	// play() was called while the sound was still loading
	/* internal */ initPending(transform: SoundTransform, startTime: number) {
		this._lastPosition = startTime > 0 ? startTime : 0;
		if (transform)
			this._soundTransform = SoundTransform._copy(transform, this.sec);
		SoundMixer._registerSoundSource(this);
	}

	public get cancelled(): boolean {
		return !!this._cancelled;
	}

	public get pendingTransform(): SoundTransform {
		return this._soundTransform;
	}

	public mix(left: Float32Array, right: Float32Array, count: number, gains: number[]): boolean {
		if (!this._active)
			return false;
		if (this._stream)
			return this._stream.mix(left, right, count, gains);
		const ch = this._channel;
		if (!this._data || !ch.isPlaying() || ch.isDecoding() || !this._data.syncCache())
			return false;
		mixInto(this._data, Math.floor(ch.currentTime * MIX_RATE), left, right, 0, count, gains);
		return true;
	}

	// half the peak to peak range, as Flash does
	private _peak(channel: Float32Array): number {
		if (!this._active)
			return 0;
		for (let i = 0; i < 1024; i++) {
			peakLeft[i] = 0;
			peakRight[i] = 0;
		}
		if (!this.mix(peakLeft, peakRight, 1024, combine(this.gains, AudioMixer.master)))
			return 0;
		let min = channel[0];
		let max = min;
		for (let i = 1; i < 1024; i++) {
			const v = channel[i];
			if (v < min)
				min = v;
			else if (v > max)
				max = v;
		}
		return Math.min(1, (max - min) / 2);
	}

	public get leftPeak(): number {
		return this._peak(peakLeft);
	}

	public get position(): number {
		if (!this._active)
			return this._lastPosition || 0;
		if (this._stream)
			return this._stream.frame / MIX_RATE * 1000;
		let t = this._channel.currentTime || 0;
		const d = this._channel.duration;
		if (d > 0 && t > d)
			t = d;
		return t * 1000;
	}

	public get rightPeak(): number {
		return this._peak(peakRight);
	}

	public get soundTransform(): SoundTransform {
		return SoundTransform._copy(this._soundTransform, this.sec);
	}

	public set soundTransform(value: SoundTransform) {
		this._soundTransform = SoundTransform._copy(value, this.sec);
		this.refreshSoundLevels();
	}

	refreshSoundLevels() {
		const volume = SoundTransform._volume(this._soundTransform);
		this.gains = SoundTransform._gains(this._soundTransform, volume);
		if (!this._active)
			return;
		// volume is applied separately on the output
		const matrix = combine(SoundTransform._gains(this._soundTransform),
			SoundTransform._gains(SoundMixer._soundTransform));
		if (this._stream) {
			this._stream.volume = volume;
			this._stream.gains = matrix;
			this._stream.updateVolume();
		} else if (this._channel) {
			this._channel.volume = volume;
			if (this._route) {
				this._route.set(matrix);
			} else {
				const pan = this._soundTransform.pan;
				this._channel.pan = isNaN(pan) ? 0 : Math.max(-1, Math.min(1, pan));
			}
		}
	}

	private soundCompleteInternal(event: EventBase) {
		if (this._channel && this._channel.duration > 0)
			this._stopInternally(this._channel.duration * 1000);
		else
			this._stopInternally();
		// we should dispatch sound events to channel, because some games use this
		const complete = new (<SecurityDomain> this.sec).flash.events.Event(Event.SOUND_COMPLETE);
		this.dispatchEvent(complete);
	}

	private _stopInternally(position?: number) {
		SoundMixer._unregisterSoundSource(this);
		if (!this._active)
			return;
		this._lastPosition = position != null ? position : this.position;
		this._active = false;
		AudioMixer.remove(this);
		if (this._route)
			this._route.dispose();
	}

	public stop() {
		if (this._stream) {
			this._stopInternally();
			this._stream.stop();
			return;
		}
		if (!this._channel) {
			this._cancelled = true;
			SoundMixer._unregisterSoundSource(this);
			release || console.log('SoundChannel.stop: No sound exists');
			return;
		}

		this._stopInternally();
		this._channel.stop();
	}

	// for ISoundSource
	stopSound() {
		this.stop();
	}

	// for ISoundSource
	updateSoundLevels(volume: number) {
		if (!this._channel) {
			return;
		}

		this._soundTransform.volume = volume;
		this.refreshSoundLevels();
	}
}
