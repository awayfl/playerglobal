import { AudioManager, WebAudioChannel } from '@awayjs/core';
import { IDENTITY, IMixSource, mixInto } from './AudioMixer';
import { MIX_RATE, SoundData } from './SoundData';

interface IChunk {
	start: number;
	data: SoundData;
	node: AudioBufferSourceNode;
}

// generated audio fed by SampleDataEvent
export class SampleStream implements IMixSource {
	public gains: number[] = IDENTITY;
	public volume: number = 1;
	public playing: boolean = false;
	private _ctx: AudioContext;
	private _out: GainNode;
	private _chunks: IChunk[] = [];
	private _start: number = 0;
	private _queued: number = 0;
	private _ended: boolean = false;
	private _timer: any = null;
	private _stoppedAt: number = 0;

	// request returns interleaved samples for the given position
	constructor(private _request: (position: number) => Float32Array, private _done: () => void) {
		this._ctx = WebAudioChannel.getAudioContext();
	}

	public start(): void {
		this.playing = true;
		if (this._ctx) {
			this._out = this._ctx.createGain();
			this._out.connect(this._ctx.destination);
			this._start = this._ctx.currentTime + 0.02;
		}
		this.updateVolume();
		this._fill();
		if (this.playing)
			this._timer = setInterval(() => this._tick(), 25);
	}

	public updateVolume(): void {
		if (this._out)
			this._out.gain.value = this.volume * AudioManager.getVolume();
	}

	public get frame(): number {
		if (!this.playing)
			return this._stoppedAt;
		if (!this._ctx)
			return 0;
		const f = Math.floor((this._ctx.currentTime - this._start) * MIX_RATE);
		return f < 0 ? 0 : f > this._queued ? this._queued : f;
	}

	private _fill(): void {
		while (this.playing && !this._ended && this._queued - this.frame < 32768) {
			const samples = this._request(this._queued);
			if (!this.playing)
				return;
			const count = Math.min(samples.length >> 1, 8192);
			if (count < 2048)
				this._ended = true;
			if (count > 0)
				this._push(samples, count);
		}
	}

	private _push(samples: Float32Array, count: number): void {
		const data = new SoundData();
		data.left = new Float32Array(count);
		data.right = new Float32Array(count);
		data.frames = count;
		for (let i = 0; i < count; i++) {
			data.left[i] = samples[i * 2];
			data.right[i] = samples[i * 2 + 1];
		}
		let node: AudioBufferSourceNode = null;
		if (this._ctx) {
			const buffer = this._ctx.createBuffer(2, count, MIX_RATE);
			const g = this.gains;
			mixInto(data, 0, buffer.getChannelData(0), buffer.getChannelData(1), 0, count, g);
			node = this._ctx.createBufferSource();
			node.buffer = buffer;
			node.connect(this._out);
			node.start(this._start + this._queued / MIX_RATE);
		}
		this._chunks.push({ start: this._queued, data: data, node: node });
		this._queued += count;
	}

	private _tick(): void {
		this.updateVolume();
		this._fill();
		if (!this.playing)
			return;
		const now = this.frame;
		while (this._chunks.length > 1 && this._chunks[0].start + this._chunks[0].data.frames <= now)
			this._chunks.shift();
		if (this._ended && now >= this._queued) {
			this.stop();
			this._done();
		}
	}

	public mix(left: Float32Array, right: Float32Array, count: number, gains: number[]): boolean {
		if (!this.playing)
			return false;
		const now = this.frame;
		for (let i = 0; i < this._chunks.length; i++) {
			const c = this._chunks[i];
			const from = Math.max(now, c.start);
			const to = Math.min(now + count, c.start + c.data.frames);
			if (to > from)
				mixInto(c.data, from - c.start, left, right, from - now, to - from, gains);
		}
		return true;
	}

	public stop(): void {
		if (!this.playing)
			return;
		this._stoppedAt = this.frame;
		this.playing = false;
		clearInterval(this._timer);
		for (let i = 0; i < this._chunks.length; i++) {
			const node = this._chunks[i].node;
			if (node) {
				node.stop();
				node.disconnect();
			}
		}
		this._chunks = [];
		if (this._out)
			this._out.disconnect();
	}
}
