import { AMF0Reader } from './AMF0Reader';

export interface IFLVTag {
	time: number; // seconds
	key: boolean;
	cts: number; // composition offset, ms
	data: Uint8Array;
	avcConfig?: Uint8Array;
}

export interface IFLVScript {
	time: number;
	name: string;
	args: any[];
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
	if (!a || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++)
		if (a[i] !== b[i]) return false;
	return true;
}

export function isFLV(d: Uint8Array): boolean {
	return d.length >= 9 && d[0] === 0x46 && d[1] === 0x4c && d[2] === 0x56;
}

// Incremental FLV demuxer
export class FLVDemuxer {
	public video: IFLVTag[] = [];
	public audio: IFLVTag[] = [];
	public scripts: IFLVScript[] = [];
	public videoCodec: number = 0;
	public audioCodec: number = -1;
	public audioFlags: number = 0;
	public avcConfig: Uint8Array = null;
	public aacConfig: Uint8Array = null;
	public cropW: number = 0;
	public cropH: number = 0;
	public duration: number = 0;
	public videoBytes: number = 0;
	public audioBytes: number = 0;
	public dataBytes: number = 0;
	private pending: Uint8Array = null;
	private header: boolean = false;
	private skip: number = 0;

	public reset(): void {
		this.pending = null;
		this.header = false;
		this.skip = 0;
	}

	public push(chunk: Uint8Array): void {
		// Skip the trailer of a tag whose body ended the previous chunk
		if (this.skip > 0) {
			const n = Math.min(this.skip, chunk.length);
			this.skip -= n;
			chunk = chunk.subarray(n);
			if (this.skip > 0 || !chunk.length) return;
		}
		let d = chunk;
		if (this.pending && this.pending.length) {
			d = new Uint8Array(this.pending.length + chunk.length);
			d.set(this.pending, 0);
			d.set(chunk, this.pending.length);
		}
		let p = 0;
		if (!this.header) {
			if (d.length < 9) {
				this.pending = d;
				return;
			}
			if (isFLV(d)) {
				p = ((d[5] << 24) | (d[6] << 16) | (d[7] << 8) | d[8]) + 4;
				if (d.length < p) {
					this.pending = d;
					return;
				}
			}
			this.header = true;
		}
		while (p + 11 <= d.length) {
			const size = (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3];
			if (p + 11 + size + 4 > d.length && p + 11 + size !== d.length)
				break;
			const ms = ((d[p + 4] << 16) | (d[p + 5] << 8) | d[p + 6]) + d[p + 7] * 0x1000000;
			const body = d.subarray(p + 11, p + 11 + size);
			if (size > 0 && !(d[p] & 0x20))
				this.tag(d[p] & 0x1f, ms / 1000, body);
			p += 15 + size;
		}
		if (p > d.length) this.skip = p - d.length;
		this.pending = p < d.length ? d.slice(p) : null;
	}

	private tag(type: number, time: number, b: Uint8Array): void {
		if (type === 9) {
			const frame = b[0] >> 4, codec = b[0] & 15;
			if (frame === 5)
				return;
			if (!this.videoCodec)
				this.videoCodec = codec;
			const tag: IFLVTag = { time: time, key: frame === 1, cts: 0, data: b.subarray(1) };
			if (codec === 7) {
				if (b[1] === 0) {
					const cfg = b.subarray(5);
					if (!sameBytes(this.avcConfig, cfg))
						this.avcConfig = cfg;
					return;
				}
				if (b[1] !== 1)
					return;
				tag.cts = (((b[2] << 16) | (b[3] << 8) | b[4]) << 8) >> 8;
				tag.data = b.subarray(5);
				tag.avcConfig = this.avcConfig;
			} else if (codec === 4 || codec === 5) {
				this.cropW = b[1] >> 4;
				this.cropH = b[1] & 15;
				tag.data = b.subarray(2);
			}
			this.video.push(tag);
			this.videoBytes += b.length;
		} else if (type === 8) {
			if (this.audioCodec < 0) {
				this.audioCodec = b[0] >> 4;
				this.audioFlags = b[0];
			}
			let data = b.subarray(1);
			if (this.audioCodec === 10) {
				if (b[1] === 0) {
					this.aacConfig = b.subarray(2);
					return;
				}
				data = b.subarray(2);
			}
			this.audio.push({ time: time, key: true, cts: 0, data: data });
			this.audioBytes += b.length;
		} else if (type === 18) {
			this.dataBytes += b.length;
			try {
				const r = new AMF0Reader(b);
				let name = r.read();
				if (name === '@setDataFrame')
					name = r.read();
				const args: any[] = [];
				while (r.available)
					args.push(r.read());
				this.scripts.push({ time: time, name: String(name), args: args });
			} catch (e) {
				console.warn('[FLV] bad script tag', e);
			}
			return;
		} else {
			return;
		}
		if (time > this.duration)
			this.duration = time;
	}
}
