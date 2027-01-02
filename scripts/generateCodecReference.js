'use strict';
// Regenerate codecParity/reference.json from the WASM decoders.
// tsDiff is the max RGBA difference from the removed TypeScript decoder, computed here for every frame.
// The TypeScript decoder sources are read from a swf-loader checkout at the commit before they were removed:
//   SWF_LOADER=<swf-loader checkout> [TS_REF=<commit>] node scripts/generateCodecReference.js [file.flv | directory ...]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cp = require('child_process');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules', 'typescript'));

const codecs = path.join(root, 'lib', 'media', 'codecs');
const outFile = path.join(__dirname, 'codecParity', 'reference.json');
const crops = [[6, 6], [3, 0], [0, 5], [1, 1]];
const TS_COMMIT = process.env.TS_REF || '275e9d8';

const inputs = process.argv.slice(2).map((p) => path.resolve(p));
if (!inputs.length) inputs.push(path.join(__dirname, 'codecParity'));

function collect(p, out) {
	if (fs.statSync(p).isDirectory()) {
		for (const f of fs.readdirSync(p).sort()) collect(path.join(p, f), out);
	} else if (p.endsWith('.flv')) out.push(p);
	return out;
}

function parseFlv(file) {
	const b = fs.readFileSync(file);
	if (b.toString('ascii', 0, 3) !== 'FLV') throw new Error('Not an FLV file: ' + file);
	let p = b.readUInt32BE(5) + 4;
	let codec = 0;
	const frames = [];
	while (p + 11 <= b.length) {
		const type = b[p], len = (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3];
		const d = b.subarray(p + 11, p + 11 + len);
		p += 15 + len;
		if (type !== 9 || !d.length || (d[0] >> 4) === 5) continue;
		codec = d[0] & 15;
		const skip = codec === 4 || codec === 5 ? 2 : 1;
		frames.push(new Uint8Array(d.subarray(skip)));
	}
	return { file, codec, frames };
}

// Compile the former TypeScript decoders from git into a temp folder
function loadTsDecoders() {
	const repo = process.env.SWF_LOADER;
	if (!repo) throw new Error('Set SWF_LOADER to a swf-loader checkout that contains ' + TS_COMMIT);
	const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'tsdec-'));
	const names = ['H263Decoder', 'H263Tables', 'VP6Decoder', 'VP6Tables', 'VideoFrame'];
	for (const n of names) {
		let src;
		try {
			src = cp.execFileSync('git', ['-C', repo, 'show', TS_COMMIT + ':lib/factories/video/' + n + '.ts'], { maxBuffer: 1 << 26 }).toString();
		} catch (e) {
			if (n === 'VP6Decoder' || n === 'VP6Tables') continue;
			throw e;
		}
		const js = ts.transpileModule(src, {
			compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.CommonJS }
		}).outputText;
		fs.writeFileSync(path.join(dir, n + '.js'), js);
	}
	return {
		spark: () => new (require(path.join(dir, 'H263Decoder.js')).H263Decoder)(),
		vp6: fs.existsSync(path.join(dir, 'VP6Decoder.js')) ?
			(alpha) => new (require(path.join(dir, 'VP6Decoder.js')).VP6Decoder)(alpha, 0, 0) : null
	};
}

function hash(a) {
	return crypto.createHash('sha256').update(a).digest('hex').slice(0, 32);
}

function cropBuf(a, w, h, cw, ch) {
	const o = Buffer.alloc(cw * ch * 4);
	for (let y = 0; y < ch; y++)
		a.copy(o, y * cw * 4, y * w * 4, (y * w + cw) * 4);
	return o;
}

// Max RGBA difference over the overlapping area
function maxDiff(a, w, h, b, bw, bh) {
	let m = 0;
	const cw = Math.min(w, bw), ch = Math.min(h, bh);
	for (let y = 0; y < ch; y++) {
		for (let x = 0; x < cw * 4; x++) {
			const d = Math.abs(a[y * w * 4 + x] - b[y * bw * 4 + x]);
			if (d > m) m = d;
		}
	}
	if (w !== bw || h !== bh) m = Math.max(m, 255);
	return m;
}

async function main() {
	const tsd = loadTsDecoders();
	const spark = (await WebAssembly.instantiate(fs.readFileSync(path.join(codecs, 'spark', 'spark.wasm')), {})).instance.exports;
	const vp6File = path.join(codecs, 'vp6', 'vp6.wasm');
	const vp6 = fs.existsSync(vp6File) ? (await WebAssembly.instantiate(fs.readFileSync(vp6File, {}), {})).instance.exports : null;
	const files = [];
	for (const p of inputs) collect(p, files);
	const ref = {
		note: 'Per-frame SHA-256 (first 32 hex chars) of the RGBA output of the WASM decoders, uncropped and for each parity crop. ' +
			'tsDiff records frames where the removed TypeScript decoder differed (the b_640x480 rounding tie, up to 3 RGBA levels).',
		crops,
		clips: {}
	};
	const previous = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : { clips: {} };
	const names = files.map((f) => path.basename(f)).sort();
	for (const name of names) {
		const file = files.find((f) => path.basename(f) === name);
		const clip = parseFlv(file);
		const codec = clip.codec;
		if (codec !== 2 && codec !== 4 && codec !== 5) continue;
		// Keep stored entries for codecs this checkout cannot decode (e.g. VP6 without the VP6 sources)
		if (codec !== 2 && !vp6) {
			if (previous.clips[name]) ref.clips[name] = previous.clips[name];
			continue;
		}
		let st, tdec;
		if (codec === 2) {
			st = spark.spark_new();
			tdec = tsd.spark();
		} else {
			if (!tsd.vp6) throw new Error('No TypeScript VP6 decoder at ' + TS_COMMIT);
			st = vp6.vp6_new(codec === 5 ? 1 : 0, 0, 0);
			tdec = tsd.vp6(codec === 5);
		}
		const frames = [];
		const ties = [];
		clip.frames.forEach((p, i) => {
			let ok;
			if (codec === 2) {
				const q = spark.spark_alloc(Math.max(1, p.length));
				new Uint8Array(spark.memory.buffer).set(p, q);
				ok = spark.spark_decode(st, q, p.length) !== 0;
				spark.spark_dealloc(q, Math.max(1, p.length));
			} else {
				const q = vp6.vp6_alloc(Math.max(1, p.length));
				if (p.length) new Uint8Array(vp6.memory.buffer).set(p, q);
				ok = vp6.vp6_decode(st, q, p.length) !== 0;
				vp6.vp6_dealloc(q, Math.max(1, p.length));
			}
			const tok = tdec.decode(p);
			if (!ok) {
				frames.push(0);
				return;
			}
			const e = codec === 2 ? spark : vp6;
			const w = codec === 2 ? spark.spark_width(st) : vp6.vp6_width(st);
			const h = codec === 2 ? spark.spark_height(st) : vp6.vp6_height(st);
			const ptr = codec === 2 ? spark.spark_rgba(st) : vp6.vp6_rgba(st);
			const a = Buffer.from(new Uint8Array(e.memory.buffer, ptr, w * h * 4));
			const rec = { w, h, hash: hash(a), crops: {} };
			for (const c of crops) {
				const cw = w - c[0], ch = h - c[1];
				rec.crops[c.join('/')] = hash(cropBuf(a, w, h, cw, ch));
			}
			if (tok) {
				const t = Buffer.from(new Uint8ClampedArray(tdec.width * tdec.height * 4).buffer);
				const tt = new Uint8ClampedArray(tdec.width * tdec.height * 4);
				tdec.toRGBA(tt);
				const d = maxDiff(a, w, h, tt, tdec.width, tdec.height);
				if (d) {
					rec.tsDiff = d;
					ties.push(i);
				}
			} else {
				rec.tsDiff = 255;
				ties.push(i);
			}
			frames.push(rec);
		});
		if (codec === 2) spark.spark_free(st); else vp6.vp6_free(st);
		ref.clips[name] = { codec, frames };
		console.log(name.padEnd(30), 'frames=' + frames.length, ties.length ? 'tsDiff=' + ties.join(',') : '');
	}
	fs.writeFileSync(outFile, JSON.stringify(ref) + '\n');
	console.log('wrote', outFile);
}

main().catch((e) => {
	console.error(e);
	process.exitCode = 1;
});
