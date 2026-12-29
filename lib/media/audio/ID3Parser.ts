import { id3v2Size } from './SoundData';

const GENRES = ('Blues|Classic Rock|Country|Dance|Disco|Funk|Grunge|Hip-Hop|Jazz|Metal|New Age|Oldies|Other|Pop|' +
	'R&B|Rap|Reggae|Rock|Techno|Industrial|Alternative|Ska|Death Metal|Pranks|Soundtrack|Euro-Techno|Ambient|' +
	'Trip-Hop|Vocal|Jazz+Funk|Fusion|Trance|Classical|Instrumental|Acid|House|Game|Sound Clip|Gospel|Noise|' +
	'AlternRock|Bass|Soul|Punk|Space|Meditative|Instrumental Pop|Instrumental Rock|Ethnic|Gothic|Darkwave|' +
	'Techno-Industrial|Electronic|Pop-Folk|Eurodance|Southern Rock|Comedy|Cult|Gangsta|Top 40|Christian Rap|' +
	'Pop/Funk|Jungle|Native American|Cabaret|New Wave|Psychadelic|Rave|Showtunes|Trailer|Lo-Fi|Tribal|Acid Punk|' +
	'Acid Jazz|Polka|Retro|Musical|Rock & Roll|Hard Rock').split('|');

export const ID3_FIELDS: Record<string, string> = {
	TIT2: 'songName', TT2: 'songName',
	TPE1: 'artist', TP1: 'artist',
	TALB: 'album', TAL: 'album',
	TYER: 'year', TYE: 'year', TDRC: 'year',
	COMM: 'comment', COM: 'comment',
	TCON: 'genre', TCO: 'genre',
	TRCK: 'track', TRK: 'track'
};

function latin1(b: Uint8Array, start: number, end: number): string {
	let s = '';
	for (let i = start; i < end && b[i]; i++)
		s += String.fromCharCode(b[i]);
	return s;
}

function decodeText(b: Uint8Array, start: number, end: number, enc: number): string {
	let s: string;
	if (enc == 0) {
		s = latin1(b, start, end);
	} else {
		let name = 'utf-8';
		if (enc == 1) {
			name = b[start] == 0xfe && b[start + 1] == 0xff ? 'utf-16be' : 'utf-16le';
		} else if (enc == 2) {
			name = 'utf-16be';
		}
		s = new TextDecoder(name).decode(b.subarray(start, end));
		const zero = s.indexOf('\0');
		if (zero >= 0)
			s = s.substring(0, zero);
	}
	return s;
}

function genre(v: string): string {
	const m = /^\(?(\d+)\)?(.*)$/.exec(v);
	if (m && (v.charAt(0) == '(' || !m[2]))
		return m[2] || GENRES[+m[1]] || v;
	return v;
}

// returns frame id -> text, or null when there is no tag
export function parseID3(b: Uint8Array): Record<string, string> {
	if (!b)
		return null;
	const tags: Record<string, string> = {};
	let found = false;
	const total = id3v2Size(b);
	if (total) {
		const version = b[3];
		const end = Math.min(total, b.length);
		const idLen = version == 2 ? 3 : 4;
		const headLen = version == 2 ? 6 : 10;
		let o = 10;
		if (version > 2 && (b[5] & 0x40)) {
			o += version == 4 ?
				((b[10] & 0x7f) << 21 | (b[11] & 0x7f) << 14 | (b[12] & 0x7f) << 7 | (b[13] & 0x7f)) :
				4 + (b[10] << 24 | b[11] << 16 | b[12] << 8 | b[13]);
		}
		while (o + headLen <= end && b[o]) {
			const id = latin1(b, o, o + idLen);
			const p = o + idLen;
			let len: number;
			if (version == 2)
				len = b[p] << 16 | b[p + 1] << 8 | b[p + 2];
			else if (version == 4)
				len = (b[p] & 0x7f) << 21 | (b[p + 1] & 0x7f) << 14 | (b[p + 2] & 0x7f) << 7 | (b[p + 3] & 0x7f);
			else
				len = (b[p] << 24 | b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3]) >>> 0;
			const body = o + headLen;
			const stop = body + len;
			if (!len || stop > end)
				break;
			const enc = b[body];
			if (id.charAt(0) == 'T' && id != 'TXXX' && id != 'TXX') {
				let text = decodeText(b, body + 1, stop, enc);
				if (id == 'TCON' || id == 'TCO')
					text = genre(text);
				tags[id] = text;
				found = true;
			} else if (id == 'COMM' || id == 'COM') {
				// skip language and description
				let q = body + 4;
				if (enc == 1 || enc == 2) {
					while (q + 1 < stop && (b[q] || b[q + 1]))
						q += 2;
					q += 2;
				} else {
					while (q < stop && b[q])
						q++;
					q++;
				}
				if (q <= stop) {
					tags[id] = decodeText(b, q, stop, enc);
					found = true;
				}
			}
			o = stop;
		}
	}
	const t = b.length - 128;
	if (!found && t >= 0 && b[t] == 0x54 && b[t + 1] == 0x41 && b[t + 2] == 0x47) {
		const set = (id: string, v: string) => {
			v = v.replace(/\s+$/, '');
			if (v) {
				tags[id] = v;
				found = true;
			}
		};
		set('TIT2', latin1(b, t + 3, t + 33));
		set('TPE1', latin1(b, t + 33, t + 63));
		set('TALB', latin1(b, t + 63, t + 93));
		set('TYER', latin1(b, t + 93, t + 97));
		if (b[t + 125] == 0 && b[t + 126]) {
			set('COMM', latin1(b, t + 97, t + 125));
			set('TRCK', String(b[t + 126]));
		} else {
			set('COMM', latin1(b, t + 97, t + 127));
		}
		if (GENRES[b[t + 127]])
			set('TCON', GENRES[b[t + 127]]);
	}
	return found ? tags : null;
}
