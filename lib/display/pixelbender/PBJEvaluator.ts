// Typed-array CPU evaluator for Pixel Bender (PBJ v1) kernels.
import { PBJOpcode, PBJParam, PBJProgram, PBJType, pbjTypeComponentCount } from './PBJParser';

export interface PBJSampler {
	width: number;
	height: number;
	channels: number;
	// Float RGBA buffer (width * height * 4) for fast sampling.
	data: Float32Array;
	isFloat?: boolean;
}

export interface PBJParamBinding {
	param: PBJParam;
	values: number[];
}

export interface PBJEvalOptions {
	width: number;
	height: number;
	offsetX?: number;
	offsetY?: number;
	// Optional inverse affine map from local pixel center to shader coord: [a, b, c, d, tx, ty].
	coordTransform?: number[];
	// true for ShaderJob (clamp OOB to edge), false for ShaderFilter (transparent black OOB).
	clampOOB: boolean;
	samplers: (PBJSampler | null)[];
	params: PBJParamBinding[];
}

// Reusable 32-bit bitcast scratch buffer.
const _bitBuf = new ArrayBuffer(4);
const _bitF32 = new Float32Array(_bitBuf);
const _bitI32 = new Int32Array(_bitBuf);

function floatToBits(f: number): number {
	_bitF32[0] = f;
	return _bitI32[0];
}

function bitsToFloat(i: number): number {
	_bitI32[0] = i;
	return _bitF32[0];
}

// Decode a 4-bit write mask (bit3=r, bit2=g, bit1=b, bit0=a) into channel indices.
const MASK_CHANNELS: number[][] = new Array(16);
for (let m = 0; m < 16; m++) {
	const ch: number[] = [];
	if (m & 8) ch.push(0);
	if (m & 4) ch.push(1);
	if (m & 2) ch.push(2);
	if (m & 1) ch.push(3);
	MASK_CHANNELS[m] = ch;
}

// Sample nearest pixel into out[0..3].
function sampleNearest(
	sampler: PBJSampler | null,
	u: number,
	v: number,
	clampOOB: boolean,
	out: Float32Array
): void {
	if (!sampler || sampler.width <= 0 || sampler.height <= 0) {
		out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 0;
		return;
	}
	const w = sampler.width;
	const h = sampler.height;
	let x = Math.floor(u);
	let y = Math.floor(v);
	if (x < 0 || x >= w || y < 0 || y >= h) {
		if (!clampOOB) {
			out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 0;
			return;
		}
		if (x < 0) x = 0; else if (x >= w) x = w - 1;
		if (y < 0) y = 0; else if (y >= h) y = h - 1;
	}
	const o = (y * w + x) * 4;
	const d = sampler.data;
	out[0] = d[o];
	out[1] = d[o + 1];
	out[2] = d[o + 2];
	out[3] = d[o + 3];
}

// Sample bilinear pixel into out[0..3].
function sampleLinear(
	sampler: PBJSampler | null,
	u: number,
	v: number,
	clampOOB: boolean,
	out: Float32Array
): void {
	if (!sampler || sampler.width <= 0 || sampler.height <= 0) {
		out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 0;
		return;
	}
	const w = sampler.width;
	const h = sampler.height;
	const fx = u - 0.5;
	const fy = v - 0.5;
	const x0 = Math.floor(fx);
	const y0 = Math.floor(fy);
	const x1 = x0 + 1;
	const y1 = y0 + 1;
	const tx = fx - x0;
	const ty = fy - y0;
	const itx = 1 - tx;
	const ity = 1 - ty;
	const w00 = itx * ity;
	const w10 = tx * ity;
	const w01 = itx * ty;
	const w11 = tx * ty;

	const d = sampler.data;
	let r = 0, g = 0, b = 0, a = 0;
	let cx0 = x0, cx1 = x1, cy0 = y0, cy1 = y1;
	if (clampOOB) {
		if (cx0 < 0) cx0 = 0; else if (cx0 >= w) cx0 = w - 1;
		if (cx1 < 0) cx1 = 0; else if (cx1 >= w) cx1 = w - 1;
		if (cy0 < 0) cy0 = 0; else if (cy0 >= h) cy0 = h - 1;
		if (cy1 < 0) cy1 = 0; else if (cy1 >= h) cy1 = h - 1;
	}

	if (clampOOB || (x0 >= 0 && x0 < w && y0 >= 0 && y0 < h)) {
		const o = (cy0 * w + cx0) * 4;
		r += d[o] * w00; g += d[o + 1] * w00; b += d[o + 2] * w00; a += d[o + 3] * w00;
	}
	if (clampOOB || (x1 >= 0 && x1 < w && y0 >= 0 && y0 < h)) {
		const o = (cy0 * w + cx1) * 4;
		r += d[o] * w10; g += d[o + 1] * w10; b += d[o + 2] * w10; a += d[o + 3] * w10;
	}
	if (clampOOB || (x0 >= 0 && x0 < w && y1 >= 0 && y1 < h)) {
		const o = (cy1 * w + cx0) * 4;
		r += d[o] * w01; g += d[o + 1] * w01; b += d[o + 2] * w01; a += d[o + 3] * w01;
	}
	if (clampOOB || (x1 >= 0 && x1 < w && y1 >= 0 && y1 < h)) {
		const o = (cy1 * w + cx1) * 4;
		r += d[o] * w11; g += d[o + 1] * w11; b += d[o + 2] * w11; a += d[o + 3] * w11;
	}

	out[0] = r; out[1] = g; out[2] = b; out[3] = a;
}

// Load initial parameter values into base register banks once per job.
function loadParams(
	params: PBJParamBinding[],
	baseF: Float32Array,
	baseI: Int32Array
): void {
	for (let i = 0; i < params.length; i++) {
		const { param, values } = params[i];
		if (!values || values.length === 0) continue;
		const regBase = param.regIndex * 4;
		const t = param.type;

		if (t === PBJType.FLOAT2X2) {
			for (let k = 0; k < 4 && k < values.length; k++) {
				baseF[regBase + k] = +values[k];
			}
		} else if (t === PBJType.FLOAT3X3) {
			// Column-major: 3 columns, each in f(N+col).rgb.
			for (let col = 0; col < 3; col++) {
				const cBase = (param.regIndex + col) * 4;
				for (let row = 0; row < 3; row++) {
					const idx = col * 3 + row;
					baseF[cBase + row] = idx < values.length ? +values[idx] : 0;
				}
			}
		} else if (t === PBJType.FLOAT4X4) {
			for (let k = 0; k < 16 && k < values.length; k++) {
				baseF[regBase + k] = +values[k];
			}
		} else {
			const ch = MASK_CHANNELS[param.mask & 0x0F];
			const n = Math.min(ch.length, values.length);
			if (param.isIntReg) {
				const isBool = t >= PBJType.BOOL && t <= PBJType.BOOL4;
				for (let k = 0; k < n; k++) {
					const v = values[k];
					baseI[regBase + ch[k]] = isBool ? (v ? 1 : 0) : (v | 0);
				}
			} else {
				for (let k = 0; k < n; k++) {
					baseF[regBase + ch[k]] = +values[k];
				}
			}
		}
	}
}

// Evaluate the kernel for all pixels, returning a Float32Array of length width * height * outChannels.
export function evaluatePBJ(program: PBJProgram, opts: PBJEvalOptions): Float32Array {
	const width = opts.width | 0;
	const height = opts.height | 0;
	const offsetX = opts.offsetX || 0;
	const offsetY = opts.offsetY || 0;
	const clampOOB = opts.clampOOB;
	const samplers = opts.samplers;

	const outChannels = pbjTypeComponentCount(program.outParam.type) || 4;
	const outBuf = new Float32Array(width * height * outChannels);
	if (width <= 0 || height <= 0) {
		return outBuf;
	}

	const fCount = (program.maxFloatReg + 4) * 4;
	const iCount = (program.maxIntReg + 4) * 4;
	const baseF = new Float32Array(fCount);
	const baseI = new Int32Array(iCount);
	loadParams(opts.params, baseF, baseI);

	const fRegs = new Float32Array(fCount);
	const iRegs = new Int32Array(iCount);
	const texTmp = new Float32Array(4);
	const matTmp = new Float32Array(16);
	const vecTmp = new Float32Array(4);

	const outCoord = program.outCoordParam;
	const outCoordBase = outCoord ? outCoord.regIndex * 4 : 0;
	const outCoordCh = outCoord ? MASK_CHANNELS[outCoord.mask & 0x0F] : null;
	const ocX = outCoordCh && outCoordCh.length > 0 ? outCoordCh[0] : 0;
	const ocY = outCoordCh && outCoordCh.length > 1 ? outCoordCh[1] : 1;

	const outRegBase = program.outParam.regIndex * 4;
	const outMaskCh = MASK_CHANNELS[program.outParam.mask & 0x0F];

	const opCount = program.opCount;
	const ops = program.op;
	const dstRegs = program.dstReg;
	const dstMasks = program.dstMask;
	const matSizes = program.matSize;
	const srcLens = program.srcLen;
	const srcRegs = program.srcReg;
	const srcSwizs = program.srcSwizzle;
	const texIdxs = program.texIdx;
	const constFs = program.constF;
	const constIs = program.constI;
	const selS1Regs = program.selSrc1Reg;
	const selS1Swizs = program.selSrc1Swiz;
	const selS2Regs = program.selSrc2Reg;
	const selS2Swizs = program.selSrc2Swiz;

	let outPtr = 0;

	for (let py = 0; py < height; py++) {
		const coordY = py + offsetY + 0.5;
		for (let px = 0; px < width; px++) {
			fRegs.set(baseF);
			iRegs.set(baseI);
			if (outCoord) {
				let cx = px + offsetX + 0.5;
				let cy = coordY;
				const ct = opts.coordTransform;
				if (ct) {
					const tx = ct[0] * cx + ct[2] * cy + ct[4];
					const ty = ct[1] * cx + ct[3] * cy + ct[5];
					cx = tx;
					cy = ty;
				}
				fRegs[outCoordBase + ocX] = cx;
				fRegs[outCoordBase + ocY] = cy;
			}

			let pc = 0;
			while (pc < opCount) {
				const code = ops[pc];

				if (code === PBJOpcode.IF) {
					const sRaw = srcRegs[pc];
					const sOff = (sRaw & 0x7FFF) * 4 + ((srcSwizs[pc] >>> 6) & 3);
					const cond = (sRaw & 0x8000) ? iRegs[sOff] : fRegs[sOff];
					if (cond === 0) {
						pc = constIs[pc];
					} else {
						pc++;
					}
					continue;
				}
				if (code === PBJOpcode.ELSE) {
					pc = constIs[pc];
					continue;
				}
				if (code === PBJOpcode.END || code === PBJOpcode.NOP) {
					pc++;
					continue;
				}

				const dRaw = dstRegs[pc];
				const dIsInt = (dRaw & 0x8000) !== 0;
				const dBase = (dRaw & 0x7FFF) * 4;
				const dMask = dstMasks[pc];
				const dCh = MASK_CHANNELS[dMask];
				const dLen = dCh.length;

				if (code === PBJOpcode.SET) {
					if (dIsInt) {
						const v = constIs[pc];
						for (let k = 0; k < dLen; k++) iRegs[dBase + dCh[k]] = v;
					} else {
						const v = constFs[pc];
						for (let k = 0; k < dLen; k++) fRegs[dBase + dCh[k]] = v;
					}
					pc++;
					continue;
				}

				const sRaw = srcRegs[pc];
				const sIsInt = (sRaw & 0x8000) !== 0;
				const sBase = (sRaw & 0x7FFF) * 4;
				const sSwiz = srcSwizs[pc];
				const s0 = (sSwiz >>> 6) & 3;
				const s1 = (sSwiz >>> 4) & 3;
				const s2 = (sSwiz >>> 2) & 3;
				const s3 = sSwiz & 3;

				if (code === PBJOpcode.TEXN || code === PBJOpcode.TEXB) {
					const u = fRegs[sBase + s0];
					const v = fRegs[sBase + s1];
					const sampler = samplers[texIdxs[pc]] || null;
					if (code === PBJOpcode.TEXN) {
						sampleNearest(sampler, u, v, clampOOB, texTmp);
					} else {
						sampleLinear(sampler, u, v, clampOOB, texTmp);
					}
					for (let k = 0; k < dLen; k++) {
						fRegs[dBase + dCh[k]] = texTmp[k];
					}
					pc++;
					continue;
				}

				if (code === PBJOpcode.SEL) {
					const cond = sIsInt ? iRegs[sBase + s0] : fRegs[sBase + s0];
					const use1 = cond !== 0;
					const cRaw = use1 ? selS1Regs![pc] : selS2Regs![pc];
					const cSwiz = use1 ? selS1Swizs![pc] : selS2Swizs![pc];
					const cBase = (cRaw & 0x7FFF) * 4;
					const cIsInt = (cRaw & 0x8000) !== 0;
					for (let k = 0; k < dLen; k++) {
						const sc = (cSwiz >>> (6 - k * 2)) & 3;
						if (dIsInt) {
							iRegs[dBase + dCh[k]] = cIsInt ? iRegs[cBase + sc] : (fRegs[cBase + sc] | 0);
						} else {
							fRegs[dBase + dCh[k]] = cIsInt ? iRegs[cBase + sc] : fRegs[cBase + sc];
						}
					}
					pc++;
					continue;
				}

				const mSize = matSizes[pc];

				// Matrix ops (MOV with matrix, MMMUL, VMMUL, MVMUL).
				if (code === PBJOpcode.MOV && mSize > 0) {
					if (mSize === 2) {
						fRegs[dBase] = fRegs[sBase];
						fRegs[dBase + 1] = fRegs[sBase + 1];
						fRegs[dBase + 2] = fRegs[sBase + 2];
						fRegs[dBase + 3] = fRegs[sBase + 3];
					} else if (mSize === 3) {
						for (let c = 0; c < 3; c++) {
							const dc = dBase + c * 4;
							const sc = sBase + c * 4;
							fRegs[dc] = fRegs[sc];
							fRegs[dc + 1] = fRegs[sc + 1];
							fRegs[dc + 2] = fRegs[sc + 2];
						}
					} else {
						for (let k = 0; k < 16; k++) fRegs[dBase + k] = fRegs[sBase + k];
					}
					pc++;
					continue;
				}

				if (code === PBJOpcode.MMMUL) {
					if (mSize === 2) {
						const a00 = fRegs[dBase], a10 = fRegs[dBase + 1], a01 = fRegs[dBase + 2], a11 = fRegs[dBase + 3];
						const b00 = fRegs[sBase], b10 = fRegs[sBase + 1], b01 = fRegs[sBase + 2], b11 = fRegs[sBase + 3];
						fRegs[dBase]     = a00 * b00 + a01 * b10;
						fRegs[dBase + 1] = a10 * b00 + a11 * b10;
						fRegs[dBase + 2] = a00 * b01 + a01 * b11;
						fRegs[dBase + 3] = a10 * b01 + a11 * b11;
					} else {
						const n = mSize;
						for (let c = 0; c < n; c++) {
							for (let r = 0; r < n; r++) {
								let sum = 0;
								for (let k = 0; k < n; k++) {
									sum += fRegs[dBase + k * 4 + r] * fRegs[sBase + c * 4 + k];
								}
								matTmp[c * 4 + r] = sum;
							}
						}
						for (let c = 0; c < n; c++) {
							for (let r = 0; r < n; r++) {
								fRegs[dBase + c * 4 + r] = matTmp[c * 4 + r];
							}
						}
					}
					pc++;
					continue;
				}

				if (code === PBJOpcode.VMMUL) {
					// Row vector * column-major matrix: out[c] = sum_r(v[r] * M[c, r]).
					const n = mSize || dLen;
					for (let k = 0; k < n; k++) vecTmp[k] = fRegs[dBase + dCh[k]];
					if (n === 2) {
						fRegs[dBase + dCh[0]] = vecTmp[0] * fRegs[sBase]     + vecTmp[1] * fRegs[sBase + 1];
						fRegs[dBase + dCh[1]] = vecTmp[0] * fRegs[sBase + 2] + vecTmp[1] * fRegs[sBase + 3];
					} else {
						for (let c = 0; c < n; c++) {
							let sum = 0;
							for (let r = 0; r < n; r++) {
								sum += vecTmp[r] * fRegs[sBase + c * 4 + r];
							}
							fRegs[dBase + dCh[c]] = sum;
						}
					}
					pc++;
					continue;
				}

				if (code === PBJOpcode.MVMUL) {
					// Column-major matrix * col vector: out[r] = sum_c(M[c, r] * v[c]).
					const n = mSize || dLen;
					for (let k = 0; k < n; k++) vecTmp[k] = fRegs[dBase + dCh[k]];
					if (n === 2) {
						fRegs[dBase + dCh[0]] = fRegs[sBase]     * vecTmp[0] + fRegs[sBase + 2] * vecTmp[1];
						fRegs[dBase + dCh[1]] = fRegs[sBase + 1] * vecTmp[0] + fRegs[sBase + 3] * vecTmp[1];
					} else {
						for (let r = 0; r < n; r++) {
							let sum = 0;
							for (let c = 0; c < n; c++) {
								sum += fRegs[sBase + c * 4 + r] * vecTmp[c];
							}
							fRegs[dBase + dCh[r]] = sum;
						}
					}
					pc++;
					continue;
				}

				// Vector reduction / cross / comparison ops.
				switch (code) {
					case PBJOpcode.NORM: {
						const n = srcLens[pc];
						let sum = 0;
						for (let k = 0; k < n; k++) {
							const v = fRegs[sBase + ((sSwiz >>> (6 - k * 2)) & 3)];
							vecTmp[k] = v;
							sum += v * v;
						}
						const inv = sum > 0 ? 1 / Math.sqrt(sum) : 0;
						for (let k = 0; k < dLen; k++) {
							fRegs[dBase + dCh[k]] = vecTmp[k] * inv;
						}
						pc++;
						continue;
					}
					case PBJOpcode.LEN: {
						const n = srcLens[pc];
						let sum = 0;
						for (let k = 0; k < n; k++) {
							const v = fRegs[sBase + ((sSwiz >>> (6 - k * 2)) & 3)];
							sum += v * v;
						}
						fRegs[dBase + dCh[0]] = Math.sqrt(sum);
						pc++;
						continue;
					}
					case PBJOpcode.DIST: {
						const n = dLen;
						let sum = 0;
						for (let k = 0; k < n; k++) {
							const diff = fRegs[dBase + dCh[k]] - fRegs[sBase + ((sSwiz >>> (6 - k * 2)) & 3)];
							sum += diff * diff;
						}
						fRegs[dBase + dCh[0]] = Math.sqrt(sum);
						pc++;
						continue;
					}
					case PBJOpcode.DOT: {
						const n = dLen;
						let sum = 0;
						for (let k = 0; k < n; k++) {
							sum += fRegs[dBase + dCh[k]] * fRegs[sBase + ((sSwiz >>> (6 - k * 2)) & 3)];
						}
						fRegs[dBase + dCh[0]] = sum;
						pc++;
						continue;
					}
					case PBJOpcode.CROSS: {
						const ax = fRegs[dBase + dCh[0]];
						const ay = fRegs[dBase + dCh[1]];
						const az = fRegs[dBase + dCh[2]];
						const bx = fRegs[sBase + s0];
						const by = fRegs[sBase + s1];
						const bz = fRegs[sBase + s2];
						fRegs[dBase + dCh[0]] = ay * bz - az * by;
						fRegs[dBase + dCh[1]] = az * bx - ax * bz;
						fRegs[dBase + dCh[2]] = ax * by - ay * bx;
						pc++;
						continue;
					}
					case PBJOpcode.EQU: {
						const a = dIsInt ? iRegs[dBase + dCh[0]] : fRegs[dBase + dCh[0]];
						const b = sIsInt ? iRegs[sBase + s0] : fRegs[sBase + s0];
						iRegs[0] = a === b ? 1 : 0;
						pc++;
						continue;
					}
					case PBJOpcode.NEQ: {
						const a = dIsInt ? iRegs[dBase + dCh[0]] : fRegs[dBase + dCh[0]];
						const b = sIsInt ? iRegs[sBase + s0] : fRegs[sBase + s0];
						iRegs[0] = a !== b ? 1 : 0;
						pc++;
						continue;
					}
					case PBJOpcode.LTN: {
						const a = dIsInt ? iRegs[dBase + dCh[0]] : fRegs[dBase + dCh[0]];
						const b = sIsInt ? iRegs[sBase + s0] : fRegs[sBase + s0];
						iRegs[0] = a < b ? 1 : 0;
						pc++;
						continue;
					}
					case PBJOpcode.LTE: {
						const a = dIsInt ? iRegs[dBase + dCh[0]] : fRegs[dBase + dCh[0]];
						const b = sIsInt ? iRegs[sBase + s0] : fRegs[sBase + s0];
						iRegs[0] = a <= b ? 1 : 0;
						pc++;
						continue;
					}
					case PBJOpcode.VEQU: {
						let eq = 1;
						for (let k = 0; k < dLen; k++) {
							const sc = (sSwiz >>> (6 - k * 2)) & 3;
							const a = dIsInt ? iRegs[dBase + dCh[k]] : fRegs[dBase + dCh[k]];
							const b = sIsInt ? iRegs[sBase + sc] : fRegs[sBase + sc];
							if (a !== b) { eq = 0; break; }
						}
						iRegs[0] = eq;
						pc++;
						continue;
					}
					case PBJOpcode.VNEQ: {
						let neq = 0;
						for (let k = 0; k < dLen; k++) {
							const sc = (sSwiz >>> (6 - k * 2)) & 3;
							const a = dIsInt ? iRegs[dBase + dCh[k]] : fRegs[dBase + dCh[k]];
							const b = sIsInt ? iRegs[sBase + sc] : fRegs[sBase + sc];
							if (a !== b) { neq = 1; break; }
						}
						iRegs[0] = neq;
						pc++;
						continue;
					}
					case PBJOpcode.ANY: {
						let res = 0;
						for (let k = 0; k < dLen; k++) {
							const sc = (sSwiz >>> (6 - k * 2)) & 3;
							const v = sIsInt ? iRegs[sBase + sc] : fRegs[sBase + sc];
							if (v !== 0) { res = 1; break; }
						}
						iRegs[dBase + dCh[0]] = res;
						pc++;
						continue;
					}
					case PBJOpcode.ALL: {
						let res = 1;
						for (let k = 0; k < dLen; k++) {
							const sc = (sSwiz >>> (6 - k * 2)) & 3;
							const v = sIsInt ? iRegs[sBase + sc] : fRegs[sBase + sc];
							if (v === 0) { res = 0; break; }
						}
						iRegs[dBase + dCh[0]] = res;
						pc++;
						continue;
					}
				}

				// Component-wise ops. Read src into vecTmp first so aliasing (dst === src) is safe.
				const swz0 = s0, swz1 = s1, swz2 = s2, swz3 = s3;
				for (let k = 0; k < dLen; k++) {
					const sc = k === 0 ? swz0 : (k === 1 ? swz1 : (k === 2 ? swz2 : swz3));
					vecTmp[k] = sIsInt ? iRegs[sBase + sc] : fRegs[sBase + sc];
				}

				if (dIsInt) {
					for (let k = 0; k < dLen; k++) {
						const di = dBase + dCh[k];
						const sv = vecTmp[k];
						switch (code) {
							case PBJOpcode.ADD: iRegs[di] = (iRegs[di] + (sv | 0)) | 0; break;
							case PBJOpcode.SUB: iRegs[di] = (iRegs[di] - (sv | 0)) | 0; break;
							case PBJOpcode.MUL: iRegs[di] = Math.imul(iRegs[di], sv | 0); break;
							case PBJOpcode.DIV: iRegs[di] = (sv | 0) !== 0 ? ((iRegs[di] / (sv | 0)) | 0) : 0; break;
							case PBJOpcode.MOV:
							case PBJOpcode.ITOB:
							case PBJOpcode.BTOI: iRegs[di] = sv | 0; break;
							case PBJOpcode.FTOI: iRegs[di] = Math.round(sv) | 0; break;
							case PBJOpcode.FTOB: iRegs[di] = floatToBits(sv); break;
							case PBJOpcode.NOT: iRegs[di] = ~(sv | 0); break;
							case PBJOpcode.AND: iRegs[di] = iRegs[di] & (sv | 0); break;
							case PBJOpcode.OR: iRegs[di] = iRegs[di] | (sv | 0); break;
							case PBJOpcode.XOR: iRegs[di] = iRegs[di] ^ (sv | 0); break;
						}
					}
				} else {
					for (let k = 0; k < dLen; k++) {
						const di = dBase + dCh[k];
						const sv = vecTmp[k];
						switch (code) {
							case PBJOpcode.ADD: fRegs[di] += sv; break;
							case PBJOpcode.SUB: fRegs[di] -= sv; break;
							case PBJOpcode.MUL: fRegs[di] *= sv; break;
							case PBJOpcode.RCP: fRegs[di] = 1 / sv; break;
							case PBJOpcode.DIV: fRegs[di] /= sv; break;
							case PBJOpcode.ATAN2: fRegs[di] = Math.atan2(fRegs[di], sv); break;
							case PBJOpcode.POW: fRegs[di] = Math.pow(fRegs[di], sv); break;
							case PBJOpcode.MOD: fRegs[di] = fRegs[di] - sv * Math.floor(fRegs[di] / sv); break;
							case PBJOpcode.MIN: fRegs[di] = Math.min(fRegs[di], sv); break;
							case PBJOpcode.MAX: fRegs[di] = Math.max(fRegs[di], sv); break;
							case PBJOpcode.STEP: fRegs[di] = fRegs[di] >= sv ? 1 : 0; break;
							case PBJOpcode.SIN: fRegs[di] = Math.sin(sv); break;
							case PBJOpcode.COS: fRegs[di] = Math.cos(sv); break;
							case PBJOpcode.TAN: fRegs[di] = Math.tan(sv); break;
							case PBJOpcode.ASIN: fRegs[di] = Math.asin(sv); break;
							case PBJOpcode.ACOS: fRegs[di] = Math.acos(sv); break;
							case PBJOpcode.ATAN: fRegs[di] = Math.atan(sv); break;
							case PBJOpcode.EXP: fRegs[di] = Math.exp(sv); break;
							case PBJOpcode.EXP2: fRegs[di] = Math.pow(2, sv); break;
							case PBJOpcode.LOG: fRegs[di] = Math.log(sv); break;
							case PBJOpcode.LOG2: fRegs[di] = Math.log2(sv); break;
							case PBJOpcode.SQR: fRegs[di] = Math.sqrt(sv); break;
							case PBJOpcode.RSQR: fRegs[di] = 1 / Math.sqrt(sv); break;
							case PBJOpcode.ABS: fRegs[di] = Math.abs(sv); break;
							case PBJOpcode.SIGN: fRegs[di] = sv > 0 ? 1 : (sv < 0 ? -1 : 0); break;
							case PBJOpcode.FLOOR: fRegs[di] = Math.floor(sv); break;
							case PBJOpcode.CEIL: fRegs[di] = Math.ceil(sv); break;
							case PBJOpcode.FRACT: fRegs[di] = sv - Math.floor(sv); break;
							case PBJOpcode.MOV:
							case PBJOpcode.ITOF: fRegs[di] = sv; break;
							case PBJOpcode.BTOF: fRegs[di] = bitsToFloat(sv | 0); break;
						}
					}
				}
				pc++;
			}

			for (let k = 0; k < outChannels; k++) {
				outBuf[outPtr++] = fRegs[outRegBase + outMaskCh[k]];
			}
		}
	}

	return outBuf;
}
