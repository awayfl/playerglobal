import { FLVDemuxer, IFLVTag } from './FLVDemuxer';

const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

function concat(parts: Uint8Array[]): Uint8Array {
	let n = 0;
	for (let i = 0; i < parts.length; i++) n += parts[i].length;
	const out = new Uint8Array(n);
	n = 0;
	for (let i = 0; i < parts.length; i++) {
		out.set(parts[i], n);
		n += parts[i].length;
	}
	return out;
}

function u32(v: number[]): Uint8Array {
	const out = new Uint8Array(v.length * 4);
	const dv = new DataView(out.buffer);
	for (let i = 0; i < v.length; i++) dv.setUint32(i * 4, v[i] >>> 0);
	return out;
}

function str(s: string): Uint8Array {
	const out = new Uint8Array(s.length);
	for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
	return out;
}

function bytes(v: number[]): Uint8Array {
	return new Uint8Array(v);
}

function box(type: string, ...parts: Uint8Array[]): Uint8Array {
	let n = 8;
	for (let i = 0; i < parts.length; i++) n += parts[i].length;
	return concat([u32([n]), str(type)].concat(parts));
}

function boxAll(type: string, parts: Uint8Array[]): Uint8Array {
	return box(type, concat(parts));
}

function fbox(type: string, flags: number, ...parts: Uint8Array[]): Uint8Array {
	return boxAll(type, [u32([flags])].concat(parts));
}

function hex(v: number): string {
	return (v < 16 ? '0' : '') + v.toString(16);
}

// Exp-Golomb reader over an SPS without emulation prevention bytes
class SPSReader {
	private d: number[] = [];
	private p: number = 0;
	constructor(src: Uint8Array) {
		for (let i = 0; i < src.length; i++) {
			if (i > 1 && src[i] === 3 && src[i - 1] === 0 && src[i - 2] === 0) continue;
			this.d.push(src[i]);
		}
	}

	public u(n: number): number {
		let v = 0;
		for (let i = 0; i < n; i++, this.p++)
			v = v * 2 + ((this.d[this.p >> 3] >> (7 - (this.p & 7))) & 1);
		return v;
	}

	public ue(): number {
		let z = 0;
		while (!this.u(1) && z < 31) z++;
		return Math.pow(2, z) - 1 + this.u(z);
	}

	public se(): number {
		const v = this.ue();
		return v & 1 ? (v + 1) / 2 : -v / 2;
	}
}

export function avcSize(cfg: Uint8Array): number[] {
	const len = (cfg[6] << 8) | cfg[7];
	const r = new SPSReader(cfg.subarray(9, 8 + len));
	const profile = r.u(8);
	r.u(16);
	r.ue();
	let chroma = 1;
	if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].indexOf(profile) >= 0) {
		chroma = r.ue();
		if (chroma === 3) r.u(1);
		r.ue();
		r.ue();
		r.u(1);
		if (r.u(1)) {
			for (let i = 0; i < (chroma === 3 ? 12 : 8); i++) {
				if (!r.u(1)) continue;
				let last = 8, next = 8;
				for (let j = 0; j < (i < 6 ? 16 : 64); j++) {
					if (next) next = (last + r.se() + 256) % 256;
					if (next) last = next;
				}
			}
		}
	}
	r.ue();
	const poc = r.ue();
	if (poc === 0) r.ue();
	else if (poc === 1) {
		r.u(1);
		r.se();
		r.se();
		const n = r.ue();
		for (let i = 0; i < n; i++) r.se();
	}
	r.ue();
	r.u(1);
	const w = (r.ue() + 1) * 16;
	let h = (r.ue() + 1) * 16;
	const frameOnly = r.u(1);
	if (!frameOnly) {
		h *= 2;
		r.u(1);
	}
	r.u(1);
	let cw = 0, ch = 0;
	if (r.u(1)) {
		const sx = chroma === 1 || chroma === 2 ? 2 : 1;
		const sy = (chroma === 1 ? 2 : 1) * (frameOnly ? 1 : 2);
		cw = (r.ue() + r.ue()) * sx;
		ch = (r.ue() + r.ue()) * sy;
	}
	return [w - cw, h - ch];
}

export function aacInfo(cfg: Uint8Array): number[] {
	let obj = cfg[0] >> 3;
	const idx = ((cfg[0] & 7) << 1) | (cfg[1] >> 7);
	const ch = (cfg[1] >> 3) & 15;
	if (obj === 31) obj = 2;
	return [obj, idx, AAC_RATES[idx] || 44100, ch || 2];
}

function esds(tag: number, body: Uint8Array): Uint8Array {
	return concat([bytes([tag, 0x80, 0x80, 0x80, body.length]), body]);
}

function trak(id: number, scale: number, dur: number, w: number, h: number, entry: Uint8Array): Uint8Array {
	const video = w > 0;
	const stbl = box('stbl',
		fbox('stsd', 0, u32([1]), entry),
		fbox('stts', 0, u32([0])),
		fbox('stsc', 0, u32([0])),
		fbox('stsz', 0, u32([0, 0])),
		fbox('stco', 0, u32([0])));
	return box('trak',
		fbox('tkhd', 7, u32([0, 0, id, 0, dur, 0, 0, 0, video ? 0 : 0x01000000].concat(MATRIX, [w * 65536, h * 65536]))),
		box('mdia',
			fbox('mdhd', 0, u32([0, 0, scale, 0, 0x55c40000])),
			fbox('hdlr', 0, u32([0]), str(video ? 'vide' : 'soun'), u32([0, 0, 0]), bytes([0])),
			box('minf',
				video ? fbox('vmhd', 1, u32([0, 0])) : fbox('smhd', 0, u32([0])),
				box('dinf', fbox('dref', 0, u32([1]), fbox('url ', 1))),
				stbl)));
}

function fragment(seq: number, id: number, start: number, tags: IFLVTag[], durs: number[]): Uint8Array {
	const run: number[] = [tags.length, 0];
	const data: Uint8Array[] = [];
	for (let i = 0; i < tags.length; i++) {
		run.push(durs[i], tags[i].data.length, tags[i].key ? 0x02000000 : 0x01010000, tags[i].cts);
		data.push(tags[i].data);
	}
	const build = () => box('moof',
		fbox('mfhd', 0, u32([seq])),
		box('traf',
			fbox('tfhd', 0x020000, u32([id])),
			fbox('tfdt', 0x01000000, u32([Math.floor(start / 4294967296), start % 4294967296])),
			fbox('trun', 0x01000f01, u32(run))));
	run[1] = build().length + 8;
	return concat([build(), boxAll('mdat', data)]);
}

export interface IRemuxed {
	mime: string;
	init: Uint8Array;
	media: Uint8Array;
	duration: number;
}

// Remux FLV H.264 (+ AAC) into fragmented MP4 for MediaSource
export function remuxFLV(flv: FLVDemuxer): IRemuxed {
	const cfg = flv.video.length && flv.video[0].avcConfig ? flv.video[0].avcConfig : flv.avcConfig;
	const size = avcSize(cfg), w = size[0], h = size[1];
	let codecs = 'avc1.' + hex(cfg[1]) + hex(cfg[2]) + hex(cfg[3]);

	const v = flv.video;
	// Start presentation at the first decode time
	let shift = Infinity;
	for (let i = 0; i < v.length; i++) shift = Math.min(shift, v[i].cts);
	if (shift) for (let i = 0; i < v.length; i++) v[i].cts -= shift;
	const vdur: number[] = [];
	let total = 0;
	for (let i = 0; i < v.length; i++) {
		let d = i + 1 < v.length ? Math.round((v[i + 1].time - v[i].time) * 1000) : (vdur[i - 1] || 40);
		if (d <= 0) d = 1;
		vdur.push(d);
		total += d;
	}
	const vstart = Math.round(v[0].time * 1000);
	let end = vstart + total;

	const avc1 = box('avc1', bytes([0, 0, 0, 0, 0, 0, 0, 1]), new Uint8Array(16),
		u32([(w << 16) | h, 0x480000, 0x480000, 0]), bytes([0, 1]), new Uint8Array(32),
		bytes([0, 0x18, 0xff, 0xff]), box('avcC', cfg));

	const a = flv.audio;
	let aentry: Uint8Array = null, rate = 0, ch = 2, extra: Uint8Array = new Uint8Array(0);
	const spf = 1024, oti = 0x40;
	if (a.length && flv.audioCodec === 10 && flv.aacConfig) {
		const info = aacInfo(flv.aacConfig);
		rate = info[2];
		ch = info[3];
		extra = esds(5, flv.aacConfig);
		codecs += ',mp4a.40.' + info[0];
	}
	let astart = 0;
	if (rate) {
		astart = Math.round(a[0].time * rate);
		end = Math.max(end, Math.round((astart + a.length * spf) * 1000 / rate));
		const dec = esds(4, concat([bytes([oti, 0x15, 0, 0, 0]), u32([0, 0]), extra]));
		aentry = box('mp4a', bytes([0, 0, 0, 0, 0, 0, 0, 1]), new Uint8Array(8),
			bytes([0, ch, 0, 16, 0, 0, 0, 0]), u32([Math.min(rate, 65535) * 65536]),
			fbox('esds', 0, esds(3, concat([bytes([0, 2, 0]), dec, esds(6, bytes([2]))]))));
	}

	const moov: Uint8Array[] = [
		fbox('mvhd', 0, u32([0, 0, 1000, end, 0x10000, 0x01000000, 0, 0].concat(MATRIX, [0, 0, 0, 0, 0, 0, 3]))),
		trak(1, 1000, end, w, h, avc1)];
	const mvex: Uint8Array[] = [fbox('mehd', 0, u32([end])), fbox('trex', 0, u32([1, 1, 0, 0, 0]))];
	if (aentry) {
		moov.push(trak(2, rate, end, 0, 0, aentry));
		mvex.push(fbox('trex', 0, u32([2, 1, 0, 0, 0])));
	}
	moov.push(boxAll('mvex', mvex));

	// Interleave fragments per GOP
	const media: Uint8Array[] = [];
	let seq = 1, t = vstart, ai = 0, at = astart;
	let current = cfg;
	for (let i = 0; i < v.length;) {
		let j = i + 1;
		while (j < v.length && !(v[j].key && j - i >= 1)) j++;
		const next = v[i].avcConfig;
		if (v[i].key && next && next !== current) {
			// New initialization segment for a changed AVC sequence header
			const n = avcSize(next);
			const entry = box('avc1', bytes([0, 0, 0, 0, 0, 0, 0, 1]), new Uint8Array(16),
				u32([(n[0] << 16) | n[1], 0x480000, 0x480000, 0]), bytes([0, 1]), new Uint8Array(32),
				bytes([0, 0x18, 0xff, 0xff]), box('avcC', next));
			const changed = moov.slice();
			changed[1] = trak(1, 1000, end, n[0], n[1], entry);
			media.push(box('ftyp', str('isom'), u32([0x200]), str('isomiso6avc1mp41')));
			media.push(boxAll('moov', changed));
			current = next;
		}
		media.push(fragment(seq++, 1, t, v.slice(i, j), vdur.slice(i, j)));
		for (let k = i; k < j; k++) t += vdur[k];
		if (aentry) {
			let aj = ai;
			const ad: number[] = [];
			while (aj < a.length && (j === v.length || a[aj].time * 1000 < t)) {
				ad.push(spf);
				aj++;
			}
			if (aj > ai) {
				media.push(fragment(seq++, 2, at, a.slice(ai, aj), ad));
				at += (aj - ai) * spf;
				ai = aj;
			}
		}
		i = j;
	}

	return {
		mime: 'video/mp4; codecs="' + codecs + '"',
		init: concat([box('ftyp', str('isom'), u32([0x200]), str('isomiso6avc1mp41')), boxAll('moov', moov)]),
		media: concat(media),
		duration: end / 1000
	};
}

// Standalone audio stream for software-decoded FLV
export function extractAudio(flv: FLVDemuxer): Blob {
	const a = flv.audio;
	if (!a.length) return null;
	const parts: Uint8Array[] = [];
	if (flv.audioCodec === 2 || flv.audioCodec === 14) {
		for (let i = 0; i < a.length; i++) parts.push(a[i].data);
		return new Blob(<any> parts, { type: 'audio/mpeg' });
	}
	if (flv.audioCodec === 10 && flv.aacConfig) {
		const info = aacInfo(flv.aacConfig);
		const obj = info[0] > 4 ? 1 : info[0] - 1;
		for (let i = 0; i < a.length; i++) {
			const n = a[i].data.length + 7;
			parts.push(bytes([0xff, 0xf1, (obj << 6) | (info[1] << 2) | (info[3] >> 2),
				((info[3] & 3) << 6) | (n >> 11), (n >> 3) & 0xff, ((n & 7) << 5) | 0x1f, 0xfc]));
			parts.push(a[i].data);
		}
		return new Blob(<any> parts, { type: 'audio/aac' });
	}
	if (flv.audioCodec === 0 || flv.audioCodec === 3) {
		const f = flv.audioFlags;
		const rate = [5512, 11025, 22050, 44100][(f >> 2) & 3];
		const bits = f & 2 ? 16 : 8, ch = f & 1 ? 2 : 1;
		let n = 0;
		for (let i = 0; i < a.length; i++) n += a[i].data.length;
		const hd = new Uint8Array(44), dv = new DataView(hd.buffer);
		hd.set(str('RIFF'), 0);
		dv.setUint32(4, 36 + n, true);
		hd.set(str('WAVEfmt '), 8);
		dv.setUint32(16, 16, true);
		dv.setUint16(20, 1, true);
		dv.setUint16(22, ch, true);
		dv.setUint32(24, rate, true);
		dv.setUint32(28, rate * ch * bits / 8, true);
		dv.setUint16(32, ch * bits / 8, true);
		dv.setUint16(34, bits, true);
		hd.set(str('data'), 36);
		dv.setUint32(40, n, true);
		parts.push(hd);
		for (let i = 0; i < a.length; i++) parts.push(a[i].data);
		return new Blob(<any> parts, { type: 'audio/wav' });
	}
	return null;
}
