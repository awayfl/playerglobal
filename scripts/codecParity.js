'use strict';
// Compare the lazy WASM codecs with the stored reference output in codecParity/reference.json.
// Usage: node scripts/codecParity.js [file.flv | directory ...]
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '..');
const ts = require(path.join(root, 'node_modules', 'typescript'));

const crypto = require('crypto');
const inputs = process.argv.slice(2).map((p) => path.resolve(p));

let tsLib;
try {
	tsLib = require(require.resolve('tslib', { paths: [root] }));
} catch (e) {
	tsLib = require('tslib');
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
	swf.registerVideoCodecPreload = () => {};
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

function lazy(env, codec) {
	return codec === 2 ? new env.spark.SparkLazyDecoder() : new env.vp6.VP6LazyDecoder(codec === 5, 0, 0);
}

function hash(a) {
	return crypto.createHash('sha256').update(a).digest('hex').slice(0, 32);
}

function render(dec) {
	const w = dec.width, h = dec.height;
	if (w < 0 || h < 0) throw new Error('Negative picture size');
	const out = new Uint8ClampedArray(w * h * 4);
	dec.toRGBA(out);
	return out;
}

// scenario: 'ready' (WASM loaded first), 'delayed' (WASM loads mid-stream), 'unavailable'
async function check(env, clip, ref, scenario, crop, releaseAt) {
	const dec = lazy(env, clip.codec);
	let failures = 0, compared = 0;
	let cropped = false, released = scenario !== 'delayed';
	const errors = [];
	const fail = (i, msg) => {
		failures++;
		if (errors.length < 4) errors.push('frame ' + i + ': ' + msg);
	};

	const compare = (i) => {
		const f = ref[i];
		if (!f) return;
		const w = f.w - (cropped && crop ? crop[0] : 0);
		const h = f.h - (cropped && crop ? crop[1] : 0);
		if (dec.width !== w || dec.height !== h) {
			fail(i, 'size ' + dec.width + 'x' + dec.height + ', expected ' + w + 'x' + h);
			return;
		}
		const out = render(dec);
		const expected = cropped && crop ? f.crops[crop.join('/')] : f.hash;
		compared++;
		if (hash(Buffer.from(out.buffer, out.byteOffset, out.byteLength)) !== expected)
			fail(i, 'output differs from reference');
	};

	// Show the picture replayed when the WASM finished loading, as the players do
	const showReplayed = (i) => {
		if (i < 0 || !dec.ready) return false;
		if (crop && !cropped) {
			dec.width -= crop[0];
			dec.height -= crop[1];
			cropped = true;
		}
		compare(i);
		return true;
	};

	let lastOk = -1;
	try {
		for (let i = 0; i < clip.frames.length; i++) {
			if (!released && i === releaseAt) {
				await env.release();
				released = true;
				showReplayed(lastOk);
			}
			const ok = dec.decode(clip.frames[i]);
			if (scenario === 'unavailable') {
				if (ok || dec.ready) fail(i, 'decoded without WASM');
				continue;
			}
			if (!released) {
				if (ok) fail(i, 'decoded before the WASM loaded');
				if (ref[i]) lastOk = i;
				continue;
			}
			if (ok !== !!ref[i]) {
				fail(i, 'decode returned ' + ok + ', reference ' + !!ref[i]);
				continue;
			}
			if (!ok) continue;
			lastOk = i;
			if (crop && !cropped) {
				// Same as MediaPlayer: reduce the decoder's reported size after the first frame
				dec.width -= crop[0];
				dec.height -= crop[1];
				cropped = true;
			}
			compare(i);
		}
		if (!released) {
			await env.release();
			released = true;
		}
		if (scenario === 'delayed' && lastOk >= 0 && compared === 0 && !showReplayed(lastOk))
			fail(lastOk, 'queued packets were not replayed');
		if (scenario !== 'unavailable' && !compared) fail(-1, 'no frame compared');
	} catch (e) {
		fail(-1, e && e.message ? e.message : String(e));
	} finally {
		dec.dispose();
	}
	return { failures, errors };
}

const crops = [[6, 6], [3, 0], [0, 5], [1, 1]];

async function main() {
	const reference = JSON.parse(fs.readFileSync(path.join(__dirname, 'codecParity', 'reference.json'), 'utf8'));
	const files = [];
	for (const p of inputs) collect(p, files);
	const clips = files.map(parseFlv).filter((c) => c.codec === 2 || (hasVP6 && (c.codec === 4 || c.codec === 5)));
	if (!clips.length) throw new Error('No supported FLV clips found');

	let failed = 0, checks = 0;
	for (const scenario of ['delayed', 'ready', 'unavailable']) {
		const env = environment(scenario === 'unavailable');
		if (scenario === 'ready') await env.release();
		if (scenario === 'unavailable') {
			await env.release();
			if (!env.shared.codecWasmFailed('spark.wasm')) throw new Error('Expected WASM loading to fail');
		}
		console.log('== ' + scenario);
		let scenarioFailed = 0;
		for (const clip of clips) {
			const name = path.basename(clip.file);
			const entry = reference.clips[name];
			if (!entry) throw new Error('No reference for ' + name);
			const ref = entry.frames;
			if (ref.length !== clip.frames.length) throw new Error('Reference frame count differs for ' + name);
			const cases = [];
			if (scenario === 'ready') cases.push(null);
			cases.push.apply(cases, crops);
			// Delayed loads at the first frame, a third of the way in, and after the last frame
			const points = scenario === 'delayed' ? [1, Math.max(1, Math.floor(clip.frames.length / 3)), clip.frames.length] : [0];
			let bad = 0;
			for (const crop of cases) {
				for (const at of points) {
					const e = scenario === 'delayed' ? environment(false) : env;
					const r = await check(e, clip, ref, scenario, crop, at);
					checks++;
					bad += r.failures;
					if (r.failures) {
						failed++;
						console.log('FAIL', name, crop ? 'crop ' + crop.join('/') : 'uncropped',
							scenario === 'delayed' ? 'load at ' + at : '', r.errors.join('; '));
					}
				}
			}
			scenarioFailed += bad;
			const ties = ref.filter((f) => f && f.tsDiff).length;
			console.log(name.padEnd(30), 'frames=' + ref.length, 'failures=' + bad + (ties ? ' tsTieFrames=' + ties : ''));
		}
		console.log('summary', scenario, 'clips=' + clips.length, 'failures=' + scenarioFailed);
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
