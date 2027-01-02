// Runtime bridge between Flash types (BitmapData, ByteArray, Vector.<Number>) and PBJEvaluator.
import { ByteArray, Errors, Float64Vector } from '@awayfl/avm2';
import { Rectangle as AwayRectangle } from '@awayjs/core';
import { SecurityDomain } from '../../SecurityDomain';
import { BitmapData } from '../BitmapData';
import { Shader } from '../Shader';
import { ShaderData } from '../ShaderData';
import { ShaderInput } from '../ShaderInput';
import { Settings } from '../../Settings';
import { unpackToRGBA } from './PBJConvert';
import { getPBJJit, PBJJitInput, PBJJitKernel, runPBJJit } from './PBJJit';
import { PBJParamBinding, PBJSampler } from './PBJEvaluator';
import { PBJProgram, pbjTypeComponentCount } from './PBJParser';

export const PBJErrors = {
	FragmentOutputType: { code: 2162, message: 'The Shader output type is not compatible for this operation.' },
	FragmentInputType: { code: 2163, message: 'The Shader input type %1 is not compatible for this operation.' },
	FragmentInputMissing: { code: 2164, message: 'The Shader input %1 is missing or an unsupported type.' },
	FragmentInputTooSmall: { code: 2165, message: 'The Shader input %1 does not have enough data.' },
	FragmentInputNoDimension: { code: 2166, message: 'The Shader input %1 lacks valid dimensions.' },
	FragmentNotEnoughInput: { code: 2167, message: 'The Shader does not have the required number of inputs for this operation.' },
	FragmentMissing: { code: 2171, message: 'The Shader object contains no byte code to execute.' },
};

export interface PBJJobSnapshot {
	program: PBJProgram;
	params: PBJParamBinding[];
	samplers: (PBJSampler | null)[];
}

// Scratch buffers for synchronous use only; the data must not outlive the call.
const _scratch: Float32Array[] = [];

function allocFloats(len: number, slot: number): Float32Array {
	if (slot < 0) return new Float32Array(len);
	let buf = _scratch[slot];
	if (!buf || buf.length !== len) {
		buf = _scratch[slot] = new Float32Array(len);
	}
	return buf;
}

// Convert BitmapData (unmultiplied ARGB bytes) to premultiplied float RGBA sampler.
export function bitmapDataToSampler(
	bmp: BitmapData,
	rx?: number,
	ry?: number,
	rw?: number,
	rh?: number
): PBJSampler {
	const adaptee = bmp.adaptee;
	const x = rx !== undefined ? (rx | 0) : 0;
	const y = ry !== undefined ? (ry | 0) : 0;
	const w = rw !== undefined ? (rw | 0) : adaptee.width;
	const h = rh !== undefined ? (rh | 0) : adaptee.height;
	const count = w * h;
	const out = new Float32Array(count * 4);
	if (count <= 0) {
		return { width: w, height: h, channels: 4, data: out };
	}
	const argb = adaptee.getPixels(new AwayRectangle(x, y, w, h));
	const inv255 = 1 / 255;
	for (let i = 0; i < count; i++) {
		const o = i * 4;
		const a = argb[o] * inv255;
		out[o] = argb[o + 1] * inv255 * a;
		out[o + 1] = argb[o + 2] * inv255 * a;
		out[o + 2] = argb[o + 3] * inv255 * a;
		out[o + 3] = a;
	}
	return { width: w, height: h, channels: 4, data: out };
}

// Convert a ShaderInput to a PBJSampler, throwing exact Flash errors on invalid inputs.
export function shaderInputToSampler(
	sec: SecurityDomain,
	name: string,
	channels: number,
	si: ShaderInput | null,
	scratchSlot: number = -1
): PBJSampler {
	if (!si || !si.input) {
		sec.throwError('ArgumentError', PBJErrors.FragmentInputMissing, name);
	}
	const input = si.input;

	if (sec.flash.display.BitmapData.axIsType(input)) {
		return bitmapDataToSampler(input as BitmapData);
	}

	if (sec.Float64Vector.axIsType(input)) {
		const w = si.width | 0;
		const h = si.height | 0;
		if (w <= 0 || h <= 0) {
			sec.throwError('ArgumentError', PBJErrors.FragmentInputNoDimension, name);
		}
		const needed = w * h * channels;
		const src = (input as Float64Vector)._view();
		if ((input as Float64Vector).length < needed) {
			sec.throwError('ArgumentError', PBJErrors.FragmentInputTooSmall, name);
		}
		const count = w * h;
		const out = allocFloats(count * 4, scratchSlot);
		unpackToRGBA(src, out, count, channels);
		return { width: w, height: h, channels, data: out, isFloat: true };
	}

	if (sec.flash.utils.ByteArray.axIsType(input)) {
		const w = si.width | 0;
		const h = si.height | 0;
		if (w <= 0 || h <= 0) {
			sec.throwError('ArgumentError', PBJErrors.FragmentInputNoDimension, name);
		}
		const neededFloats = w * h * channels;
		const neededBytes = neededFloats * 4;
		if ((input as ByteArray).length < neededBytes) {
			sec.throwError('ArgumentError', PBJErrors.FragmentInputTooSmall, name);
		}
		const raw: any = (input as any)._buffer;
		const count = w * h;
		const out = allocFloats(count * 4, scratchSlot);
		const base = raw instanceof Uint8Array ? raw.byteOffset : 0;
		if (channels >= 1 && channels <= 4 && (base & 3) === 0) {
			unpackToRGBA(new Float32Array(raw instanceof Uint8Array ? raw.buffer : raw, base, neededFloats), out, count, channels);
		} else {
			const dv = raw instanceof Uint8Array ? new DataView(raw.buffer, raw.byteOffset, (input as ByteArray).length) : new DataView(raw, 0, (input as ByteArray).length);
			let bp = 0;
			for (let i = 0; i < count; i++) {
				const o = i * 4;
				out[o] = channels >= 1 ? dv.getFloat32(bp, true) : 0;
				if (channels >= 1) bp += 4;
				out[o + 1] = channels >= 2 ? dv.getFloat32(bp, true) : 0;
				if (channels >= 2) bp += 4;
				out[o + 2] = channels >= 3 ? dv.getFloat32(bp, true) : 0;
				if (channels >= 3) bp += 4;
				out[o + 3] = channels >= 4 ? dv.getFloat32(bp, true) : 1;
				if (channels >= 4) bp += 4;
			}
		}
		return { width: w, height: h, channels, data: out, isFloat: true };
	}

	sec.throwError('ArgumentError', PBJErrors.FragmentInputMissing, name);
	return null as any;
}

// Snapshot parameter values from ShaderData (falling back to defaultValue if replaced).
export function snapshotParams(sec: SecurityDomain, data: ShaderData, program: PBJProgram): PBJParamBinding[] {
	const bindings: PBJParamBinding[] = [];
	for (let i = 0; i < program.params.length; i++) {
		const p = program.params[i];
		const prop = data.axGetPublicProperty(p.name);
		let vals: number[] | null = null;
		if (sec.flash.display.ShaderParameter.axIsType(prop) && prop.value) {
			const arr = prop.value.value;
			vals = new Array(arr.length);
			for (let k = 0; k < arr.length; k++) {
				vals[k] = +arr[k];
			}
		} else {
			// Fallback to defaultValue metadata if present.
			for (let m = 0; m < p.meta.length; m++) {
				if (p.meta[m].key === 'defaultValue' && Array.isArray(p.meta[m].value)) {
					vals = (p.meta[m].value as number[]).slice();
					break;
				}
			}
		}
		if (vals) {
			bindings.push({ param: p, values: vals });
		}
	}
	return bindings;
}

// Snapshot a Shader for ShaderJob or ShaderFilter.
// If overrideInput0 is provided (for ShaderFilter), texture index 0 uses it directly.
export function snapshotShader(
	sec: SecurityDomain,
	shader: Shader | null,
	overrideInput0?: PBJSampler | null,
	reuseBuffers: boolean = false
): PBJJobSnapshot {
	if (!shader || !shader.data || !shader.data._program) {
		sec.throwError('ArgumentError', PBJErrors.FragmentMissing);
	}
	const data = shader.data;
	const program = data._program!;
	const params = snapshotParams(sec, data, program);
	const samplers: (PBJSampler | null)[] = [];

	for (let i = 0; i < program.textures.length; i++) {
		const tex = program.textures[i];
		if (overrideInput0 !== undefined && tex.index === 0) {
			samplers[0] = overrideInput0;
			continue;
		}
		const prop = data.axGetPublicProperty(tex.name);
		const si = sec.flash.display.ShaderInput.axIsType(prop) ? (prop as ShaderInput) : null;
		samplers[tex.index] = shaderInputToSampler(sec, tex.name, tex.channels, si, reuseBuffers ? tex.index : -1);
	}

	return { program, params, samplers };
}

let _jitTmp: Float32Array = null;

function jitTmp(len: number): Float32Array {
	if (!_jitTmp || _jitTmp.length !== len) _jitTmp = new Float32Array(len);
	return _jitTmp;
}

function byteArrayFloats(ba: ByteArray, len: number): Float32Array | null {
	const raw: any = (ba as any)._buffer;
	if (raw instanceof Uint8Array) {
		return (raw.byteOffset & 3) === 0 ? new Float32Array(raw.buffer, raw.byteOffset, len) : null;
	}
	return new Float32Array(raw, 0, len);
}

// Backend timing for one kernel at one size.
interface PBJChoice {
	pixels: number;
	glRuns: number;
	jitRuns: number;
	glTime: number;
	jitTime: number;
	epoch: number;
}

const PROBE_RUNS = 8;
// Bumped when a kernel moves to JS, since the GPU stall it absorbed may shift to another job.
let _epoch = 0;
let _timed: PBJChoice = null;
let _timedJit: boolean = false;
let _timedStart: number = 0;

function getChoice(program: PBJProgram, pixels: number): PBJChoice {
	const holder = program as PBJProgram & { _choice?: PBJChoice };
	let c = holder._choice;
	if (!c || c.pixels !== pixels) {
		c = holder._choice = { pixels, glRuns: 0, jitRuns: 0, glTime: Infinity, jitTime: Infinity, epoch: _epoch };
	}
	return c;
}

// Start timing a probe run; endJitProbe() records it.
function startProbe(c: PBJChoice, jit: boolean): void {
	_timed = c;
	_timedJit = jit;
	_timedStart = performance.now();
}

export function endJitProbe(): void {
	const c = _timed;
	if (!c) return;
	_timed = null;
	const t = performance.now() - _timedStart;
	// Skip the first runs while shaders compile and the JIT warms up.
	if (_timedJit) {
		if (c.jitRuns++ >= 3 && t < c.jitTime) c.jitTime = t;
	} else if (c.glRuns++ >= 3 && t < c.glTime) {
		c.glTime = t;
	}
	if (c.glRuns === PROBE_RUNS && c.jitRuns === PROBE_RUNS) {
		if (c.jitTime < c.glTime) _epoch++;
		c.epoch = _epoch;
	}
}

// Pick the compiled JS kernel when it beats WebGL for this job.
// Repeated jobs are timed on both backends, then the faster one is kept.
function pickJit(program: PBJProgram, w: number, h: number, probe: boolean): PBJJitKernel | null {
	if (probe) _timed = null;
	if (w <= 0 || h <= 0) return null;
	if (!Settings.ENABLE_PIXELBENDER_WEBGL) return getPBJJit(program);
	const budget = Settings.PIXELBENDER_JIT_BUDGET;
	if (!(budget > 0)) return null;
	const pixels = w * h;
	const c = getChoice(program, pixels);
	if (probe && c.epoch !== _epoch && c.glRuns === PROBE_RUNS && c.jitRuns === PROBE_RUNS && c.jitTime >= c.glTime) {
		c.epoch = _epoch;
		c.glRuns = 3;
		c.glTime = Infinity;
	}
	if (c.glRuns < PROBE_RUNS) {
		if (probe) startProbe(c, false);
		return null;
	}
	const kernel = getPBJJit(program);
	if (!kernel || pixels * kernel.cost > budget) return null;
	if (c.jitRuns < PROBE_RUNS) {
		if (!probe) return null;
		startProbe(c, true);
		return kernel;
	}
	return c.jitTime < c.glTime ? kernel : null;
}

// Run a float ShaderJob directly on its Vector/ByteArray data with compiled JS.
// Returns false to leave the job (and any input errors) to the regular path.
export function runJitJob(sec: SecurityDomain, shader: Shader, target: any, w: number, h: number): boolean {
	const kernel = pickJit(shader.data._program, w, h, true);
	if (!kernel) return false;
	if (runDirect(sec, shader.data, kernel, target, w, h)) {
		endJitProbe();
		return true;
	}
	_timed = null;
	return false;
}

function runDirect(sec: SecurityDomain, data: ShaderData, kernel: PBJJitKernel, target: any, w: number, h: number): boolean {
	const program = data._program;

	const len = w * h * (pbjTypeComponentCount(program.outParam.type) || 4);
	const isVec = sec.Float64Vector.axIsType(target);
	if (isVec ? (target.fixed && target.length < len) : (target.length < len * 4)) return false;

	const inputs: PBJJitInput[] = [];
	let alias = false;
	for (let i = 0; i < program.textures.length; i++) {
		const tex = program.textures[i];
		const si = data.axGetPublicProperty(tex.name);
		if (!sec.flash.display.ShaderInput.axIsType(si) || !si.input) return false;
		const iw = si.width | 0;
		const ih = si.height | 0;
		const input = si.input;
		const n = iw * ih * tex.channels;
		if (iw <= 0 || ih <= 0) return false;
		let view: Float64Array | Float32Array;
		if (sec.Float64Vector.axIsType(input)) {
			if (input.length < n) return false;
			view = input._view();
		} else if (sec.flash.utils.ByteArray.axIsType(input)) {
			if (input.length < n * 4) return false;
			view = byteArrayFloats(input, n);
			if (!view) return false;
		} else {
			return false;
		}
		if (input === target) alias = true;
		inputs[tex.index] = { data: view, width: iw, height: ih };
	}
	const params = snapshotParams(sec, data, program);
	let out: Float64Array | Float32Array;
	if (isVec) {
		if (target.length < len) target.length = len;
		out = target._view();
	} else {
		out = byteArrayFloats(target, len);
	}
	if (alias || !out) {
		const tmp = jitTmp(len);
		runPBJJit(program, kernel, params, inputs, w, h, tmp);
		if (out) out.set(tmp);
		else writeOutputToTarget(sec, target, tmp, program, w, h);
	} else {
		runPBJJit(program, kernel, params, inputs, w, h, out);
	}
	return true;
}

// Same choice as runJitJob but from a snapshot; the result is only valid until the next call.
export function evaluateJitSnapshot(snap: PBJJobSnapshot, w: number, h: number): Float32Array | null {
	const program = snap.program;
	const kernel = pickJit(program, w, h, false);
	if (!kernel) return null;
	const inputs: PBJJitInput[] = [];
	for (let i = 0; i < program.textures.length; i++) {
		const idx = program.textures[i].index;
		const s = snap.samplers[idx];
		if (!s) return null;
		inputs[idx] = { data: s.data, width: s.width, height: s.height, rgba: true };
	}
	const out = jitTmp(w * h * (pbjTypeComponentCount(program.outParam.type) || 4));
	runPBJJit(program, kernel, snap.params, inputs, w, h, out);
	return out;
}

function clamp01(v: number): number {
	return v < 0 ? 0 : (v > 1 ? 1 : v);
}

// Write evaluated float output into a BitmapData region (premultiplied -> unmultiplied ARGB).
export function writeOutputToBitmapData(
	outBuf: Float32Array,
	outChannels: number,
	width: number,
	height: number,
	dst: BitmapData,
	dx: number = 0,
	dy: number = 0,
	cover: Uint8ClampedArray | null = null
): void {
	const adaptee = dst.adaptee;
	const dstW = adaptee.width;
	const dstH = adaptee.height;

	// Clip destination region.
	const x0 = Math.max(0, dx);
	const y0 = Math.max(0, dy);
	const x1 = Math.min(dstW, dx + width);
	const y1 = Math.min(dstH, dy + height);
	const cw = x1 - x0;
	const ch = y1 - y0;
	if (cw <= 0 || ch <= 0) return;

	const argb = new Uint8ClampedArray(cw * ch * 4);
	let dp = 0;

	for (let y = y0; y < y1; y++) {
		const sy = y - dy;
		const row = sy * width;
		for (let x = x0; x < x1; x++) {
			const sx = x - dx;
			const pi = row + sx;
			const c = cover ? cover[pi] : 255;
			if (c === 0) {
				dp += 4;
				continue;
			}
			const sp = pi * outChannels;
			const r = outBuf[sp];
			const g = outChannels >= 2 ? outBuf[sp + 1] : 0;
			const b = outChannels >= 3 ? outBuf[sp + 2] : 0;

			if (outChannels >= 4) {
				const aByte = Math.round(clamp01(outBuf[sp + 3]) * 255);
				argb[dp] = c < 255 ? Math.round(aByte * c / 255) : aByte;
				if (aByte === 0) {
					argb[dp + 1] = 0;
					argb[dp + 2] = 0;
					argb[dp + 3] = 0;
				} else {
					const rPm = Math.round(clamp01(r) * 255);
					const gPm = Math.round(clamp01(g) * 255);
					const bPm = Math.round(clamp01(b) * 255);
					argb[dp + 1] = rPm >= aByte ? 255 : Math.round((rPm * 255) / aByte);
					argb[dp + 2] = gPm >= aByte ? 255 : Math.round((gPm * 255) / aByte);
					argb[dp + 3] = bPm >= aByte ? 255 : Math.round((bPm * 255) / aByte);
				}
			} else {
				argb[dp] = c;
				argb[dp + 1] = Math.round(clamp01(r) * 255);
				argb[dp + 2] = Math.round(clamp01(g) * 255);
				argb[dp + 3] = Math.round(clamp01(b) * 255);
			}
			dp += 4;
		}
	}

	adaptee.setPixels(new AwayRectangle(x0, y0, cw, ch), argb);
}

// Write premultiplied RGBA8 WebGL readback into a BitmapData region (unmultiplied ARGB).
export function writeRGBA8ToBitmapData(
	rgba: Uint8Array,
	outChannels: number,
	width: number,
	height: number,
	dst: BitmapData,
	dx: number = 0,
	dy: number = 0,
	cover: Uint8ClampedArray | null = null
): void {
	const adaptee = dst.adaptee;
	const dstW = adaptee.width;
	const dstH = adaptee.height;

	const x0 = Math.max(0, dx);
	const y0 = Math.max(0, dy);
	const x1 = Math.min(dstW, dx + width);
	const y1 = Math.min(dstH, dy + height);
	const cw = x1 - x0;
	const ch = y1 - y0;
	if (cw <= 0 || ch <= 0) return;

	const argb = new Uint8ClampedArray(cw * ch * 4);
	let dp = 0;

	for (let y = y0; y < y1; y++) {
		const sy = y - dy;
		const row = sy * width;
		for (let x = x0; x < x1; x++) {
			const sx = x - dx;
			const pi = row + sx;
			const c = cover ? cover[pi] : 255;
			if (c === 0) {
				dp += 4;
				continue;
			}
			const sp = pi * 4;
			const rPm = rgba[sp];
			const gPm = rgba[sp + 1];
			const bPm = rgba[sp + 2];

			if (outChannels >= 4) {
				const aByte = rgba[sp + 3];
				argb[dp] = c < 255 ? Math.round(aByte * c / 255) : aByte;
				if (aByte === 0) {
					argb[dp + 1] = 0;
					argb[dp + 2] = 0;
					argb[dp + 3] = 0;
				} else {
					argb[dp + 1] = rPm >= aByte ? 255 : Math.round((rPm * 255) / aByte);
					argb[dp + 2] = gPm >= aByte ? 255 : Math.round((gPm * 255) / aByte);
					argb[dp + 3] = bPm >= aByte ? 255 : Math.round((bPm * 255) / aByte);
				}
			} else {
				argb[dp] = c;
				argb[dp + 1] = rPm;
				argb[dp + 2] = gPm;
				argb[dp + 3] = bPm;
			}
			dp += 4;
		}
	}

	adaptee.setPixels(new AwayRectangle(x0, y0, cw, ch), argb);
}

// Write evaluated float output into a target (BitmapData, ByteArray, or Float64Vector).
export function writeOutputToTarget(
	sec: SecurityDomain,
	target: any,
	outBuf: Float32Array,
	program: PBJProgram,
	width: number,
	height: number
): void {
	const outChannels = pbjTypeComponentCount(program.outParam.type) || 4;

	if (sec.flash.display.BitmapData.axIsType(target)) {
		if (outChannels < 3) {
			sec.throwError('ArgumentError', PBJErrors.FragmentOutputType);
		}
		writeOutputToBitmapData(outBuf, outChannels, width, height, target, 0, 0);
		return;
	}

	if (sec.Float64Vector.axIsType(target)) {
		const len = outBuf.length;
		const vec = target as Float64Vector;
		if (vec.length < len) {
			vec.length = len;
		}
		vec._view().set(outBuf);
		return;
	}

	if (sec.flash.utils.ByteArray.axIsType(target)) {
		const neededBytes = outBuf.length * 4;
		const ba = target as ByteArray;
		if (ba.length < neededBytes) {
			ba.length = neededBytes;
		}
		const raw: any = (ba as any)._buffer;
		const base = raw instanceof Uint8Array ? raw.byteOffset : 0;
		if ((base & 3) === 0) {
			new Float32Array(raw instanceof Uint8Array ? raw.buffer : raw, base, outBuf.length).set(outBuf);
			return;
		}
		const dv = raw instanceof Uint8Array ? new DataView(raw.buffer, raw.byteOffset, ba.length) : new DataView(raw, 0, ba.length);
		for (let i = 0; i < outBuf.length; i++) {
			dv.setFloat32(i * 4, outBuf[i], true);
		}
		return;
	}

	sec.throwError('ArgumentError', Errors.InvalidParamError);
}

export function validateTarget(sec: SecurityDomain, target: any): void {
	if (target === null || target === undefined) {
		sec.throwError('TypeError', Errors.NullPointerError, 'target');
	}
	if (!(sec.flash.display.BitmapData.axIsType(target)) && !(sec.flash.utils.ByteArray.axIsType(target)) && !(sec.Float64Vector.axIsType(target))) {
		sec.throwError('ArgumentError', Errors.InvalidParamError);
	}
}
