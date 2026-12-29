import { WaveAudio, WaveAudioData, WebAudioChannel } from '@awayjs/core';

export const MIX_RATE = 44100;

// decoded samples plus metadata for one WaveAudio
export class SoundData {
	public left: Float32Array = null;
	public right: Float32Array = null;
	public rate: number = MIX_RATE;
	public frames: number = 0;
	public bytes: Uint8Array = null;
	public size: number = 0;
	public duration: number = 0;
	public decoding: boolean = false;
	public failed: boolean = false;
	public id: number;
	private _meta: any;
	private _blob: Blob;
	private _waiting: (() => void)[] = [];

	public static fromAsset(asset: WaveAudio): SoundData {
		const cached: SoundData = (<any> asset)._soundData;
		if (cached)
			return cached;

		const data = new SoundData();
		data.id = asset.id;
		const raw: any = (<any> asset)._data;
		if (raw) {
			data._meta = raw.meta;
			data.size = raw.size || 0;
			if (raw._buffer)
				data._setBytes(new Uint8Array(raw._buffer));
			else if (raw._blob)
				data._blob = raw._blob;
		}
		if (data._meta && data._meta.samplesCount && data._meta.sampleRate)
			data.duration = data._meta.samplesCount / data._meta.sampleRate;
		data.syncCache();
		(<any> asset)._soundData = data;
		return data;
	}

	public static fromBytes(bytes: Uint8Array): WaveAudio {
		const asset = new WaveAudio(new WaveAudioData(bytes.buffer));
		SoundData.fromAsset(asset);
		return asset;
	}

	public static fromPCM(left: Float32Array, right: Float32Array, rate: number, size: number): WaveAudio {
		// playback goes through a 16 bit wav so core can own the channel
		const asset = new WaveAudio(new WaveAudioData(encodeWav(left, right, rate)));
		const data = new SoundData();
		data.id = asset.id;
		data.size = size;
		data._setPCM(left, right, rate);
		(<any> asset)._soundData = data;
		return asset;
	}

	public get decoded(): boolean {
		return this.left != null;
	}

	// pick up samples core already decoded for playback
	public syncCache(): boolean {
		if (this.left)
			return true;
		const buffer = WebAudioChannel._decodeCache[this.id];
		if (buffer)
			this._setBuffer(buffer);
		return this.left != null;
	}

	public decode(done?: () => void): void {
		if (this.syncCache() || this.failed) {
			if (done)
				done();
			return;
		}
		if (done)
			this._waiting.push(done);
		if (this.decoding)
			return;
		this.decoding = true;

		if (this.bytes) {
			this._decodeBytes();
		} else if (this._blob) {
			const reader = new FileReader();
			reader.onload = () => {
				this._setBytes(new Uint8Array(<ArrayBuffer> reader.result));
				this._blob = null;
				this._decodeBytes();
			};
			reader.onerror = () => this._finish(true);
			reader.readAsArrayBuffer(this._blob);
		} else {
			this._finish(true);
		}
	}

	private _setBytes(bytes: Uint8Array): void {
		this.bytes = bytes;
		const wav = parseWav(bytes);
		if (wav) {
			this._setPCM(wav.left, wav.right, wav.rate);
			return;
		}
		if (!this.duration)
			this.duration = mp3Duration(bytes);
	}

	private _setPCM(left: Float32Array, right: Float32Array, rate: number): void {
		this.left = left;
		this.right = right;
		this.rate = rate;
		this.frames = left.length;
		this.duration = left.length / rate;
	}

	private _setBuffer(buffer: AudioBuffer): void {
		const left = buffer.getChannelData(0);
		const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
		this._setPCM(left, right, buffer.sampleRate);
	}

	private _decodeBytes(): void {
		if (this.left) {
			this._finish(false);
			return;
		}
		const meta = this._meta;
		let ctx: BaseAudioContext = null;
		try {
			ctx = WebAudioChannel.getOfflineContext(2, 1, meta && meta.sampleRate ? meta.sampleRate : MIX_RATE);
		} catch (e) {
			ctx = WebAudioChannel._audioCtx;
		}
		if (!ctx) {
			this._finish(true);
			return;
		}
		let settled = false;
		const ok = (buffer: AudioBuffer) => {
			if (settled)
				return;
			settled = true;
			if (!WebAudioChannel._decodeCache[this.id])
				WebAudioChannel._decodeCache[this.id] = trimBuffer(ctx, buffer, meta);
			this.syncCache();
			this._finish(false);
		};
		const fail = () => {
			if (settled)
				return;
			settled = true;
			this._finish(true);
		};
		try {
			const copy = this.bytes.buffer.slice(this.bytes.byteOffset, this.bytes.byteOffset + this.bytes.byteLength);
			const promise: any = ctx.decodeAudioData(copy, ok, fail);
			if (promise && promise.catch)
				promise.catch(fail);
		} catch (e) {
			fail();
		}
	}

	private _finish(failed: boolean): void {
		this.decoding = false;
		this.failed = failed;
		const waiting = this._waiting;
		this._waiting = [];
		for (let i = 0; i < waiting.length; i++)
			waiting[i]();
	}

	// sample at a 44.1kHz frame index
	public sample(channel: Float32Array, frame: number): number {
		if (this.rate == MIX_RATE)
			return frame >= 0 && frame < this.frames ? channel[frame] : 0;
		const pos = frame * this.rate / MIX_RATE;
		const i = Math.floor(pos);
		if (i < 0 || i >= this.frames)
			return 0;
		const a = channel[i];
		const b = i + 1 < this.frames ? channel[i + 1] : a;
		return a + (b - a) * (pos - i);
	}
}

// same trimming core does for embedded mp3
function trimBuffer(ctx: BaseAudioContext, buffer: AudioBuffer, meta: any): AudioBuffer {
	if (!meta || !(meta.startOffset > 0))
		return buffer;
	const originalRate = meta.sampleRate || buffer.sampleRate;
	const begin = Math.ceil((buffer.sampleRate * meta.startOffset) / originalRate);
	const length = ((buffer.sampleRate * (meta.samplesCount || buffer.length)) / originalRate) | 0;
	if (length <= 0)
		return buffer;
	const end = Math.min(buffer.length, length + begin);
	const res = ctx.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate);
	for (let i = 0; i < buffer.numberOfChannels; i++)
		res.getChannelData(i).set(buffer.getChannelData(i).subarray(begin, end));
	return res;
}

function encodeWav(left: Float32Array, right: Float32Array, rate: number): ArrayBuffer {
	const channels = left === right ? 1 : 2;
	const frames = left.length;
	const bytes = frames * channels * 2;
	const buffer = new ArrayBuffer(44 + bytes);
	const view = new DataView(buffer);
	const tag = (o: number, s: string) => {
		for (let i = 0; i < 4; i++)
			view.setUint8(o + i, s.charCodeAt(i));
	};
	tag(0, 'RIFF');
	view.setUint32(4, 36 + bytes, true);
	tag(8, 'WAVE');
	tag(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, channels, true);
	view.setUint32(24, Math.round(rate), true);
	view.setUint32(28, Math.round(rate) * channels * 2, true);
	view.setUint16(32, channels * 2, true);
	view.setUint16(34, 16, true);
	tag(36, 'data');
	view.setUint32(40, bytes, true);
	let o = 44;
	for (let i = 0; i < frames; i++) {
		view.setInt16(o, toInt16(left[i]), true);
		o += 2;
		if (channels == 2) {
			view.setInt16(o, toInt16(right[i]), true);
			o += 2;
		}
	}
	return buffer;
}

function toInt16(v: number): number {
	const s = Math.round(v * 32768) || 0;
	return s > 32767 ? 32767 : s < -32768 ? -32768 : s;
}

function tagAt(b: Uint8Array, o: number): string {
	return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
}

function parseWav(b: Uint8Array): { left: Float32Array, right: Float32Array, rate: number } {
	if (b.length < 44 || tagAt(b, 0) != 'RIFF' || tagAt(b, 8) != 'WAVE')
		return null;
	const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
	let format = 0, channels = 0, rate = 0, bits = 0;
	let o = 12;
	while (o + 8 <= b.length) {
		const tag = tagAt(b, o);
		const len = view.getUint32(o + 4, true);
		const body = o + 8;
		if (tag == 'fmt ' && body + 16 <= b.length) {
			format = view.getUint16(body, true);
			channels = view.getUint16(body + 2, true);
			rate = view.getUint32(body + 4, true);
			bits = view.getUint16(body + 14, true);
		} else if (tag == 'data') {
			if (format != 1 || !channels || !rate || (bits != 8 && bits != 16))
				return null;
			const step = bits / 8;
			const frames = Math.floor(Math.min(len, b.length - body) / (step * channels));
			const left = new Float32Array(frames);
			const right = channels > 1 ? new Float32Array(frames) : left;
			for (let i = 0, p = body; i < frames; i++, p += step * channels) {
				if (bits == 16) {
					left[i] = view.getInt16(p, true) / 32768;
					if (channels > 1)
						right[i] = view.getInt16(p + 2, true) / 32768;
				} else {
					left[i] = (b[p] - 128) / 128;
					if (channels > 1)
						right[i] = (b[p + 1] - 128) / 128;
				}
			}
			return { left: left, right: right, rate: rate };
		}
		o = body + len + (len & 1);
	}
	return null;
}

const MP3_BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const MP3_BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const MP3_RATES = [44100, 48000, 32000];

export function id3v2Size(b: Uint8Array): number {
	if (b.length < 10 || b[0] != 0x49 || b[1] != 0x44 || b[2] != 0x33)
		return 0;
	return 10 + ((b[6] & 0x7f) << 21 | (b[7] & 0x7f) << 14 | (b[8] & 0x7f) << 7 | (b[9] & 0x7f));
}

// duration in seconds from the mp3 frame headers
export function mp3Duration(b: Uint8Array): number {
	let o = id3v2Size(b);
	let seconds = 0;
	while (o + 4 <= b.length) {
		if (b[o] != 0xff || (b[o + 1] & 0xe0) != 0xe0) {
			o++;
			continue;
		}
		const version = (b[o + 1] >> 3) & 3;
		const layer = (b[o + 1] >> 1) & 3;
		const rateIndex = (b[o + 2] >> 2) & 3;
		const bitrate = (version == 3 ? MP3_BITRATES_V1 : MP3_BITRATES_V2)[b[o + 2] >> 4];
		if (version == 1 || layer != 1 || rateIndex == 3 || !bitrate) {
			o++;
			continue;
		}
		const rate = MP3_RATES[rateIndex] / (version == 3 ? 1 : version == 2 ? 2 : 4);
		const samples = version == 3 ? 1152 : 576;
		const len = Math.floor(samples / 8 * bitrate * 1000 / rate) + ((b[o + 2] >> 1) & 1);
		seconds += samples / rate;
		o += len;
	}
	return seconds;
}
