import { BaseAudioChannel, IAudioChannel, WebAudioChannel } from '@awayjs/core';
import { MIX_RATE, SoundData } from './SoundData';

// gains: [leftToLeft, leftToRight, rightToLeft, rightToRight]
export const IDENTITY = [1, 0, 0, 1];

export function combine(a: number[], b: number[]): number[] {
	return [
		a[0] * b[0] + a[1] * b[2],
		a[0] * b[1] + a[1] * b[3],
		a[2] * b[0] + a[3] * b[2],
		a[2] * b[1] + a[3] * b[3]
	];
}

export function isIdentity(m: number[]): boolean {
	return m[0] == 1 && m[1] == 0 && m[2] == 0 && m[3] == 1;
}

export interface IMixSource {
	// adds mixed samples to out, returns false when nothing was added
	mix(left: Float32Array, right: Float32Array, count: number, gains: number[]): boolean;
	gains: number[];
}

export function mixInto(data: SoundData, start: number, left: Float32Array, right: Float32Array,
	offset: number, count: number, g: number[]): void {
	for (let i = 0; i < count; i++) {
		const l = data.sample(data.left, start + i);
		const r = data.sample(data.right, start + i);
		left[offset + i] += l * g[0] + r * g[2];
		right[offset + i] += l * g[1] + r * g[3];
	}
}

// routes a core channel through a 2x2 gain matrix
export class MatrixRoute {
	private _channel: any;
	private _gains: number[] = IDENTITY;
	private _input: GainNode;
	private _nodes: GainNode[];
	private _output: ChannelMergerNode;
	private _source: AudioNode;

	constructor(channel: IAudioChannel) {
		this._channel = channel;
		channel.addEventListener(BaseAudioChannel.RESTART, () => this._attach());
	}

	public static supports(channel: IAudioChannel): boolean {
		const c: any = channel;
		return !!(c && c._audioCtx && c._gainNode && c._audioCtx.createChannelSplitter);
	}

	public set(gains: number[]): void {
		this._gains = gains;
		if (!this._input) {
			if (isIdentity(gains))
				return;
			const ctx: AudioContext = this._channel._audioCtx;
			this._input = ctx.createGain();
			// upmix mono so both sides get the signal
			this._input.channelCount = 2;
			this._input.channelCountMode = 'explicit';
			this._input.channelInterpretation = 'speakers';
			const split = ctx.createChannelSplitter(2);
			this._output = ctx.createChannelMerger(2);
			this._input.connect(split);
			this._nodes = [];
			for (let i = 0; i < 4; i++) {
				const node = ctx.createGain();
				split.connect(node, i >> 1);
				node.connect(this._output, 0, i & 1);
				this._nodes.push(node);
			}
			this._output.connect(this._channel._gainNode);
		}
		for (let i = 0; i < 4; i++)
			this._nodes[i].gain.value = gains[i];
		this._attach();
	}

	private _attach(): void {
		const source: AudioNode = this._channel._source;
		if (!this._input || !source || source === this._source)
			return;
		source.disconnect();
		source.connect(this._input);
		this._source = source;
	}

	public dispose(): void {
		if (this._output)
			this._output.disconnect();
		this._source = null;
	}
}

const FFT_SIZE = 2048;
const WINDOW = 512;
const mixLeft = new Float32Array(WINDOW);
const mixRight = new Float32Array(WINDOW);
const re = new Float64Array(FFT_SIZE);
const im = new Float64Array(FFT_SIZE);
let cosTable: Float64Array = null;
let sinTable: Float64Array = null;

function fft(): void {
	if (!cosTable) {
		cosTable = new Float64Array(FFT_SIZE / 2);
		sinTable = new Float64Array(FFT_SIZE / 2);
		for (let i = 0; i < FFT_SIZE / 2; i++) {
			cosTable[i] = Math.cos(2 * Math.PI * i / FFT_SIZE);
			sinTable[i] = -Math.sin(2 * Math.PI * i / FFT_SIZE);
		}
	}
	for (let i = 1, j = 0; i < FFT_SIZE; i++) {
		let bit = FFT_SIZE >> 1;
		for (; j & bit; bit >>= 1)
			j ^= bit;
		j ^= bit;
		if (i < j) {
			const t = re[i];
			re[i] = re[j];
			re[j] = t;
		}
	}
	for (let len = 2; len <= FFT_SIZE; len <<= 1) {
		const half = len >> 1;
		const step = FFT_SIZE / len;
		for (let i = 0; i < FFT_SIZE; i += len) {
			for (let k = 0; k < half; k++) {
				const c = cosTable[k * step];
				const s = sinTable[k * step];
				const a = i + k;
				const b = a + half;
				const tr = re[b] * c - im[b] * s;
				const ti = re[b] * s + im[b] * c;
				re[b] = re[a] - tr;
				im[b] = im[a] - ti;
				re[a] += tr;
				im[a] += ti;
			}
		}
	}
}

// Flash: 512 samples zero padded to 2048, log of the real part
function toSpectrum(samples: Float32Array): void {
	for (let i = 0; i < FFT_SIZE; i++) {
		re[i] = i < WINDOW ? samples[i] : 0;
		im[i] = 0;
	}
	fft();
	for (let i = 0; i < WINDOW; i++) {
		const v = Math.abs(re[i]);
		samples[i] = v > 1 ? Math.log(v) / 4 : 0;
	}
}

function clip(v: number): number {
	return v > 1 ? 1 : v < -1 ? -1 : v;
}

export class AudioMixer {
	public static sources: IMixSource[] = [];
	// global SoundMixer transform
	public static master: number[] = IDENTITY;

	public static add(source: IMixSource): void {
		AudioMixer.sources.push(source);
	}

	public static remove(source: IMixSource): void {
		const i = AudioMixer.sources.indexOf(source);
		if (i >= 0)
			AudioMixer.sources.splice(i, 1);
	}

	public static computeSpectrum(out: Float32Array, fftMode: boolean, stretch: number): void {
		for (let i = 0; i < WINDOW; i++) {
			mixLeft[i] = 0;
			mixRight[i] = 0;
		}
		let active = false;
		const sources = AudioMixer.sources;
		for (let i = 0; i < sources.length; i++) {
			if (sources[i].mix(mixLeft, mixRight, WINDOW, combine(sources[i].gains, AudioMixer.master)))
				active = true;
		}
		// timeline sounds played directly by core
		const channels = WebAudioChannel._channels;
		for (let i = 0; i < channels.length; i++) {
			const ch: any = channels[i];
			if (!ch || ch._mixOwned || !ch.isPlaying() || ch.isDecoding() || !ch.owner)
				continue;
			const data = SoundData.fromAsset(ch.owner);
			if (!data.syncCache())
				continue;
			const v = ch.volume;
			mixInto(data, Math.floor(ch.currentTime * MIX_RATE), mixLeft, mixRight, 0, WINDOW,
				combine([v, 0, 0, v], AudioMixer.master));
			active = true;
		}
		if (!active) {
			for (let i = 0; i < 512; i++)
				out[i] = 0;
			return;
		}
		for (let i = 0; i < WINDOW; i++) {
			mixLeft[i] = clip(mixLeft[i]);
			mixRight[i] = clip(mixRight[i]);
		}
		if (fftMode) {
			toSpectrum(mixLeft);
			toSpectrum(mixRight);
		}
		// 0 takes every other value, 1 and 2 are 1:1, above that values repeat
		const repeat = stretch > 2 ? stretch - 1 : 1;
		for (let i = 0; i < 256; i++) {
			const j = stretch == 0 ? i * 2 : Math.floor(i / repeat);
			out[i] = mixLeft[j];
			out[256 + i] = mixRight[j];
		}
	}
}
