'use strict';
// Compare the lazy WASM codecs with the plain TS decoders.
// Usage: node scripts/codecParity.js [file.flv | directory ...] [--swf-loader path]
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules', 'typescript'));

const args = process.argv.slice(2);
let swfRoot = '';
const inputs = [];
for (let i = 0; i < args.length; i++) {
	if (args[i] === '--swf-loader') swfRoot = path.resolve(args[++i]);
	else inputs.push(path.resolve(args[i]));
}

function findDir(name, start) {
	let dir = start;
	while (true) {
		const p = path.join(dir, 'node_modules', name);
		if (fs.existsSync(p)) return fs.realpathSync(p);
		const parent = path.dirname(dir);
		if (parent === dir) throw new Error('Cannot find ' + name);
		dir = parent;
	}
}

if (!swfRoot) swfRoot = findDir('@awayfl/swf-loader', root);
let tsLib;
try {
	tsLib = require(require.resolve('tslib', { paths: [root] }));
} catch (e) {
	tsLib = require(findDir('tslib', root));
}

const codecs = path.join(root, 'lib', 'media', 'codecs');
const hasVP6 = fs.existsSync(path.join(codecs, 'vp6', 'VP6Wasm.ts'));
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

const compiled = Object.create(null);
function compile(file) {
	if (!compiled[file]) {
		compiled[file] = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
			fileName: file,
			compilerOptions: {
				target: ts.ScriptTarget.ES2017,
				module: ts.ModuleKind.CommonJS,
				importHelpers: true,
				esModuleInterop: false
			}
		}).outputText;
	}
	return compiled[file];
}

// Fresh module state for each scenario, because the WASM loader caches its result
function environment(unavailable) {
	const cache = Object.create(null);
	const pending = [];
	let available = false;

	function fetchFile(url) {
		const name = path.basename(String(url));
		if (unavailable) return Promise.reject(new Error('WASM unavailable'));
		const file = path.join(codecs, name.replace('.wasm', ''), name);
		const response = () => {
			if (!fs.existsSync(file)) return { ok: false, status: 404 };
			const b = fs.readFileSync(file);
			return {
				ok: true,
				arrayBuffer: () => Promise.resolve(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength))
			};
		};
		if (available) return Promise.resolve(response());
		return new Promise((resolve) => pending.push(() => resolve(response())));
	}

	const swf = Object.create(null);
	swf.registerVideoDecoderFactory = () => {};
	const context = vm.createContext({
		console, window: {}, document: { currentScript: null, getElementsByTagName: () => [] },
		fetch: fetchFile, WebAssembly, Uint8Array, Uint8ClampedArray, Int8Array, Int16Array, Uint16Array,
		Int32Array, Uint32Array, Float32Array, Float64Array, ArrayBuffer, DataView, Math, Promise,
		Error, Object, Array, FinalizationRegistry, process
	});

	function load(file) {
		if (!file.endsWith('.ts') && !file.endsWith('.js'))
			file += fs.existsSync(file + '.ts') ? '.ts' : '.js';
		file = path.resolve(file);
		if (cache[file]) return cache[file].exports;
		const mod = { exports: {} };
		cache[file] = mod;
		const req = (name) => {
			if (name === 'tslib') return tsLib;
			if (name === '@awayfl/swf-loader') return swf;
			if (name.startsWith('.')) {
				const p = path.resolve(path.dirname(file), name);
				if (p === path.join(root, 'lib', 'PlayerGlobal')) return { PlayerGlobal: { builtinsBaseUrl: '' } };
				return load(p);
			}
			throw new Error('Unexpected import ' + name + ' in ' + file);
		};
		const fn = vm.runInContext('(function(require,module,exports){' + compile(file) + '\n})', context, { filename: file });
		fn(req, mod, mod.exports);
		return mod.exports;
	}

	// Source checkout or published swf-loader package
	let video = path.join(swfRoot, 'lib', 'factories', 'video');
	if (!fs.existsSync(path.join(video, 'H263Decoder.ts')) && !fs.existsSync(path.join(video, 'H263Decoder.js')))
		video = path.join(swfRoot, 'dist', 'lib', 'factories', 'video');
	swf.H263Decoder = load(path.join(video, 'H263Decoder')).H263Decoder;
	if (hasVP6) swf.VP6Decoder = load(path.join(video, 'VP6Decoder')).VP6Decoder;
	const spark = load(path.join(codecs, 'spark', 'SparkWasm'));
	const vp6 = hasVP6 ? load(path.join(codecs, 'vp6', 'VP6Wasm')) : null;
	const shared = load(path.join(codecs, 'WasmCodec'));

	async function release() {
		available = true;
		while (pending.length) pending.shift()();
		await spark.loadSparkWasm();
		if (vp6) await vp6.loadVP6Wasm();
	}

	return { swf, spark, vp6, shared, release };
}

function plain(env, codec) {
	return codec === 2 ? new env.swf.H263Decoder() : new env.swf.VP6Decoder(codec === 5, 0, 0);
}

function lazy(env, codec) {
	return codec === 2 ? new env.spark.SparkLazyDecoder() : new env.vp6.VP6LazyDecoder(codec === 5, 0, 0);
}

function cropPixels(f, w, h) {
	const out = new Uint8ClampedArray(w * h * 4);
	for (let y = 0; y < h; y++)
		out.set(f.pixels.subarray(y * f.w * 4, (y * f.w + w) * 4), y * w * 4);
	return out;
}

function difference(a, b) {
	if (a.length !== b.length) return 999;
	let m = 0;
	for (let i = 0; i < a.length; i++) {
		const d = Math.abs(a[i] - b[i]);
		if (d > m) m = d;
	}
	return m;
}

function render(dec) {
	const w = dec.width, h = dec.height;
	if (w < 0 || h < 0) throw new Error('Negative picture size');
	const out = new Uint8ClampedArray(w * h * 4);
	dec.toRGBA(out);
	return out;
}

function reference(env, clip) {
	const dec = plain(env, clip.codec);
	return clip.frames.map((p) => {
		const ok = dec.decode(p);
		if (!ok) return { ok: false };
		return { ok: true, w: dec.width, h: dec.height, pixels: render(dec) };
	});
}

async function check(env, clip, ref, scenario, crop) {
	const dec = lazy(env, clip.codec);
	const direct = clip.codec === 2 ? null : plain(env, clip.codec);
	const first = ref.findIndex((f) => f.ok);
	let max = 0, failures = 0, tsFrames = 0, wasmFrames = 0;
	let cropped = false, switched = false;
	const errors = [];
	const fail = (i, msg) => {
		failures++;
		if (errors.length < 4) errors.push('frame ' + i + ': ' + msg);
	};

	const compare = (i) => {
		const f = ref[i];
		const w = f.w - (cropped && crop ? crop[0] : 0);
		const h = f.h - (cropped && crop ? crop[1] : 0);
		if (dec.width !== w || dec.height !== h) {
			fail(i, 'size ' + dec.width + 'x' + dec.height + ', expected ' + w + 'x' + h);
			return;
		}
		const out = render(dec);
		let d = difference(out, cropPixels(f, w, h));
		if (direct) {
			if (direct.width !== w || direct.height !== h) fail(i, 'direct TS size differs');
			else d = Math.max(d, difference(out, render(direct)));
		}
		max = Math.max(max, d);
		if (d) fail(i, 'max diff ' + d);
	};

	try {
		for (let i = 0; i < clip.frames.length; i++) {
			// Stay on TS for one more frame after cropping, then switch to WASM
			const lateSwitch = crop && crop[0] === 3;
			if (scenario === 'ts-before-switch' && cropped && !switched && i > first + 1 && !lateSwitch) {
				await env.release();
				switched = true;
			}
			const ok = dec.decode(clip.frames[i]);
			if (direct) {
				const directOk = direct.decode(clip.frames[i]);
				if (directOk !== ref[i].ok) fail(i, 'direct TS decode returned ' + directOk);
			}
			if (ok !== ref[i].ok) {
				max = 999;
				fail(i, 'decode returned ' + ok + ', TS returned ' + ref[i].ok);
			}
			if (dec.wasm) wasmFrames++;
			else tsFrames++;
			if (!ok || !ref[i].ok) continue;

			if (crop && i === first) {
				// Same as MediaPlayer: reduce the decoder's reported size after the first frame
				dec.width -= crop[0];
				dec.height -= crop[1];
				if (direct) {
					direct.width -= crop[0];
					direct.height -= crop[1];
				}
				cropped = true;
			}
			if (dec.ts && (dec.ts.width !== ref[i].w || dec.ts.height !== ref[i].h))
				fail(i, 'TS decoder dimensions changed to ' + dec.ts.width + 'x' + dec.ts.height);
			const switchNow = scenario === 'ts-before-switch' && cropped && !switched && i > first + 1 && lateSwitch;
			if (switchNow) {
				// Switch while converting the current frame
				await env.release();
				switched = true;
			}
			compare(i);
			if (switchNow && dec.wasm) wasmFrames++;
		}

		// Short clips may end before the delayed switch; switch while rendering the last frame
		if (scenario === 'ts-before-switch' && !switched) {
			await env.release();
			switched = true;
			const last = ref.length - 1;
			if (last >= 0 && ref[last].ok) compare(last);
			else render(dec);
			if (dec.wasm) wasmFrames++;
		}
		if (scenario === 'wasm-unavailable' && wasmFrames) fail(0, 'unexpected WASM decoding');
		if (scenario === 'ts-before-switch' && crop && (!tsFrames || !wasmFrames))
			fail(0, 'did not cover both TS and WASM');
		if (scenario === 'after-switch' && crop && (tsFrames || !wasmFrames))
			fail(0, 'did not decode entirely on WASM');
	} catch (e) {
		fail(-1, e && e.message ? e.message : String(e));
	} finally {
		dec.dispose();
	}
	return { max, failures, errors };
}

const crops = [[6, 6], [3, 0], [0, 5], [1, 1]];

async function main() {
	const files = [];
	for (const p of inputs) collect(p, files);
	const clips = files.map(parseFlv).filter((c) => c.codec === 2 || (hasVP6 && (c.codec === 4 || c.codec === 5)));
	if (!clips.length) throw new Error('No supported FLV clips found');

	let failed = 0, checks = 0;
	for (const scenario of ['ts-before-switch', 'after-switch', 'wasm-unavailable']) {
		const env = environment(scenario === 'wasm-unavailable');
		if (scenario === 'after-switch') await env.release();
		if (scenario === 'wasm-unavailable') {
			await env.release();
			if (!env.shared.codecWasmFailed('spark.wasm')) throw new Error('Expected WASM loading to fail');
		}
		console.log('== ' + scenario);
		let scenarioMax = 0, scenarioFailed = 0;
		for (const clip of clips) {
			const ref = reference(env, clip);
			if (!ref.some((f) => f.ok)) throw new Error('No decodable frames in ' + clip.file);
			const cases = [];
			if (scenario === 'after-switch') cases.push(null);
			cases.push(...crops);
			let max = 0, bad = 0;
			for (const crop of cases) {
				// A delayed load must start fresh, so use a new environment for this scenario
				const e = scenario === 'ts-before-switch' ? environment(false) : env;
				const r = await check(e, clip, ref, scenario, crop);
				checks++;
				max = Math.max(max, r.max);
				bad += r.failures;
				if (r.failures) {
					failed++;
					console.log('FAIL', path.basename(clip.file), crop ? 'crop ' + crop.join('/') : 'uncropped', r.errors.join('; '));
				}
			}
			scenarioMax = Math.max(scenarioMax, max);
			scenarioFailed += bad;
			console.log(path.basename(clip.file).padEnd(30), 'frames=' + ref.length, 'maxDiff=' + max, 'failures=' + bad);
		}
		console.log('summary', scenario, 'clips=' + clips.length, 'maxDiff=' + scenarioMax, 'failures=' + scenarioFailed);
	}
	console.log((failed ? 'FAILED' : 'PASSED') + ': ' + checks + ' checks, ' + failed + ' failed');
	if (failed) process.exitCode = 1;
}

const warn = console.warn;
let warnings = 0;
console.warn = (...a) => {
	if (warnings++ < 10) warn(...a.map((v) => v instanceof Error || (v && v.name === 'Error') ? v.message : v));
};
main().catch((e) => {
	console.error(e);
	process.exitCode = 1;
});
