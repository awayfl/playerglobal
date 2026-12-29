import { ByteArray, ASObject, Errors } from '@awayfl/avm2';
import { SoundTransform } from './SoundTransform';
import { MovieClip as AwayMovieClip } from '@awayjs/scene';
import { AudioManager } from '@awayjs/core';
import { AudioMixer } from './audio/AudioMixer';

const spectrum = new Float32Array(512);
const spectrumBytes = new ArrayBuffer(2048);
const spectrumView = new DataView(spectrumBytes);
const STRETCH_ERROR = { code: 2027, message: 'Parameter %1 must be a non-negative number; got %2.' };

/**
 * Copyright 2014 Mozilla Foundation
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// Class: SoundMixer

export interface ISoundSource {
	soundTransform: SoundTransform;
	updateSoundLevels(volume: number);
	stopSound();
	refreshSoundLevels?(): void;
}

export class SoundMixer extends ASObject {

	// Called whenever the class is initialized.
	static classInitializer: any = null;

	// List of static symbols to link.
	static classSymbols: string [] = null; // [];

	// List of instance symbols to link.
	static instanceSymbols: string [] = null; // [];

	constructor () {
		super();
	}

	private static _masterVolume = 1;
	private static _registeredSoundSources: ISoundSource[] = [];
	private static _bufferTime = 5;
	static _soundTransform: SoundTransform;
	private static _audioPlaybackMode: string = 'ambient';
	private static _useSpeakerphoneForVoice: boolean = false;

	static get bufferTime(): number /*int*/ {
		return SoundMixer._bufferTime;
	}

	static set bufferTime(bufferTime: number /*int*/) {
		SoundMixer._bufferTime = bufferTime | 0;
	}

	static get soundTransform(): SoundTransform {
		return SoundTransform._copy(SoundMixer._soundTransform, this.sec);
	}

	static set soundTransform(sndTransform: SoundTransform) {
		SoundMixer._soundTransform = SoundTransform._copy(sndTransform, this.sec);
		AudioMixer.master = SoundTransform._gains(SoundMixer._soundTransform,
			SoundTransform._volume(SoundMixer._soundTransform));
		SoundMixer._updateAllSoundSources();
		const sources = SoundMixer._registeredSoundSources;
		for (let i = 0; i < sources.length; i++) {
			if (sources[i].refreshSoundLevels)
				sources[i].refreshSoundLevels();
		}
	}

	static get audioPlaybackMode(): string {
		return SoundMixer._audioPlaybackMode;
	}

	static set audioPlaybackMode(value: string) {
		SoundMixer._audioPlaybackMode = value;
	}

	static get useSpeakerphoneForVoice(): boolean {
		return SoundMixer._useSpeakerphoneForVoice;
	}

	static set useSpeakerphoneForVoice(value: boolean) {
		SoundMixer._useSpeakerphoneForVoice = !!value;
	}

	static stopAll(): void {
		// stopping unregisters, so walk a copy
		const sources = SoundMixer._registeredSoundSources.slice();
		SoundMixer._registeredSoundSources = [];
		sources.forEach((e) => e.stopSound());

		AwayMovieClip.stopSounds();
	}

	static computeSpectrum(
		outputArray: ByteArray,
		FFTMode: boolean = false,
		stretchFactor: number /*int*/ = 0
	): void {
		if (!outputArray)
			this.sec.throwError('TypeError', Errors.NullPointerError, 'sound');
		stretchFactor = stretchFactor | 0;
		if (stretchFactor < 0)
			this.sec.throwError('RangeError', STRETCH_ERROR, 'stretchFactor', String(stretchFactor));

		AudioMixer.computeSpectrum(spectrum, !!FFTMode, stretchFactor);
		const little = outputArray.endian == 'littleEndian';
		for (let i = 0; i < 512; i++)
			spectrumView.setFloat32(i * 4, spectrum[i], little);
		outputArray.length = 2048;
		outputArray.position = 0;
		outputArray.writeRawBytes(new Uint8Array(spectrumBytes));
		outputArray.position = 0;
	}

	static areSoundsInaccessible(): boolean {
		return false;
	}

	static _getMasterVolume(): number {
		return SoundMixer._masterVolume;
	}

	static _setMasterVolume(volume) {
		volume = +volume;
		SoundMixer._masterVolume = volume;
		SoundMixer._updateAllSoundSources();
	}

	static _registerSoundSource(source: ISoundSource) {
		SoundMixer._registeredSoundSources.push(source);
	}

	static _unregisterSoundSource(source: ISoundSource) {
		const index =  SoundMixer._registeredSoundSources.indexOf(source);
		if (index >= 0) {
			SoundMixer._registeredSoundSources.splice(index, 1);
		}
	}

	static _updateAllSoundSources() {
		let volume = SoundMixer._getMasterVolume();
		if (SoundMixer._soundTransform) {
			volume *= SoundTransform._volume(SoundMixer._soundTransform);
		}

		AudioManager.setVolume(volume, -1);
	}
}
