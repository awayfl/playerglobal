// Transpiler from parsed Pixel Bender (PBJ v1) bytecode to GLSL ES 1.00 / 3.00.
import { PBJParamBinding, PBJSampler } from './PBJEvaluator';
import { PBJOpcode, PBJParam, PBJProgram, PBJType, pbjTypeComponentCount } from './PBJParser';

export interface PBJGLSLOptions {
	clampOOB: boolean;
	glsl300: boolean;
}

export interface PBJGLSLResult {
	fragment: string;
	glsl300: boolean;
	clampOOB: boolean;
	textures: number[];
}

export interface PBJUniformData {
	name: string;
	type: number;
	values: number[];
}

export interface PBJExtraTextureData {
	index: number;
	width: number;
	height: number;
	data: Float32Array;
}

const COMP_CHARS = ['x', 'y', 'z', 'w'];

const MASK_SWIZZLE: string[] = new Array(16);
for (let m = 0; m < 16; m++) {
	let s = '';
	if (m & 8) s += 'x';
	if (m & 4) s += 'y';
	if (m & 2) s += 'z';
	if (m & 1) s += 'w';
	MASK_SWIZZLE[m] = s;
}

function fmtFloat(v: number): string | null {
	if (!isFinite(v)) return null;
	if (v === 0) return '0.0';
	const s = String(v);
	return (s.indexOf('.') >= 0 || s.indexOf('e') >= 0 || s.indexOf('E') >= 0) ? s : s + '.0';
}

function vecType(isInt: boolean, len: number): string {
	if (isInt) {
		if (len <= 1) return 'int';
		if (len === 2) return 'ivec2';
		if (len === 3) return 'ivec3';
		return 'ivec4';
	}
	if (len <= 1) return 'float';
	if (len === 2) return 'vec2';
	if (len === 3) return 'vec3';
	return 'vec4';
}

function uniformGLSLType(t: number): string {
	switch (t) {
		case PBJType.FLOAT: return 'float';
		case PBJType.FLOAT2: return 'vec2';
		case PBJType.FLOAT3: return 'vec3';
		case PBJType.FLOAT4: return 'vec4';
		case PBJType.FLOAT2X2: return 'mat2';
		case PBJType.FLOAT3X3: return 'mat3';
		case PBJType.FLOAT4X4: return 'mat4';
		case PBJType.INT:
		case PBJType.BOOL: return 'int';
		case PBJType.INT2:
		case PBJType.BOOL2: return 'ivec2';
		case PBJType.INT3:
		case PBJType.BOOL3: return 'ivec3';
		case PBJType.INT4:
		case PBJType.BOOL4: return 'ivec4';
		default: return 'float';
	}
}

function swizStr(swiz: number, len: number): string {
	let s = '';
	for (let k = 0; k < len; k++) {
		s += COMP_CHARS[(swiz >>> (6 - k * 2)) & 3];
	}
	return s;
}

function regExpr(rawReg: number, swiz: number, len: number, wantInt: boolean): string {
	const isInt = (rawReg & 0x8000) !== 0;
	const idx = rawReg & 0x7FFF;
	const base = (isInt ? 'i' : 'f') + idx + '.' + swizStr(swiz, len);
	if (isInt === wantInt) return base;
	return vecType(wantInt, len) + '(' + base + ')';
}

function scalarConst(isInt: boolean, v: number): string {
	if (isInt) return String(v | 0);
	return fmtFloat(v) || '0.0';
}

function vecConst(isInt: boolean, len: number, v: number): string {
	const s = scalarConst(isInt, v);
	if (len <= 1) return s;
	return vecType(isInt, len) + '(' + s + ')';
}

function padVec(expr: string, fromLen: number, toLen: number, isInt: boolean): string {
	if (fromLen === toLen) return expr;
	if (fromLen > toLen) return '(' + expr + ').' + 'xyzw'.slice(0, toLen);
	const zero = isInt ? '0' : '0.0';
	let extra = '';
	for (let i = fromLen; i < toLen; i++) extra += ', ' + zero;
	return vecType(isInt, toLen) + '(' + expr + extra + ')';
}

// Pack parameter values into exact uniform array length.
export function packParamUniformValues(param: PBJParam, values: number[] | null): number[] {
	const count = pbjTypeComponentCount(param.type) || 1;
	const out: number[] = new Array(count);
	const isBool = param.type >= PBJType.BOOL && param.type <= PBJType.BOOL4;
	const isInt = param.isIntReg;
	for (let i = 0; i < count; i++) {
		const raw = values && i < values.length ? values[i] : 0;
		if (isBool) {
			out[i] = raw ? 1 : 0;
		} else if (isInt) {
			out[i] = raw | 0;
		} else {
			out[i] = +raw || 0;
		}
	}
	return out;
}

// Build uniform list for all exposed params of a program.
export function buildParamUniforms(program: PBJProgram, bindings: PBJParamBinding[]): PBJUniformData[] {
	const result: PBJUniformData[] = new Array(program.params.length);
	for (let i = 0; i < program.params.length; i++) {
		const p = program.params[i];
		let vals: number[] | null = null;
		for (let j = 0; j < bindings.length; j++) {
			if (bindings[j].param === p) {
				vals = bindings[j].values;
				break;
			}
		}
		result[i] = {
			name: 'uP' + p.index,
			type: p.type,
			values: packParamUniformValues(p, vals),
		};
	}
	return result;
}

// Build extra texture descriptors (indices >= 1) for ShaderFilter.
export function buildExtraTextures(program: PBJProgram, samplers: (PBJSampler | null)[]): PBJExtraTextureData[] {
	const extras: PBJExtraTextureData[] = [];
	for (let i = 0; i < program.textures.length; i++) {
		const tex = program.textures[i];
		if (tex.index === 0) continue;
		const s = samplers[tex.index];
		if (s && s.width > 0 && s.height > 0) {
			extras.push({
				index: tex.index,
				width: s.width,
				height: s.height,
				data: s.data,
			});
		}
	}
	return extras;
}

interface PBJProgramGLSLCache {
	_glslCache?: (PBJGLSLResult | null)[];
}

// Cache key: (glsl300 ? 2 : 0) | (clampOOB ? 1 : 0)
export function transpilePBJToGLSL(program: PBJProgram, opts: PBJGLSLOptions): PBJGLSLResult | null {
	const cacheHolder = program as PBJProgram & PBJProgramGLSLCache;
	const cacheIdx = (opts.glsl300 ? 2 : 0) | (opts.clampOOB ? 1 : 0);
	if (cacheHolder._glslCache && cacheHolder._glslCache[cacheIdx] !== undefined) {
		return cacheHolder._glslCache[cacheIdx];
	}

	const res = compilePBJToGLSL(program, opts);
	if (!cacheHolder._glslCache) {
		cacheHolder._glslCache = new Array(4);
	}
	cacheHolder._glslCache[cacheIdx] = res;
	return res;
}

function compilePBJToGLSL(program: PBJProgram, opts: PBJGLSLOptions): PBJGLSLResult | null {
	const glsl300 = opts.glsl300;
	const clampOOB = opts.clampOOB;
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

	let usesTexN = false;
	let usesTexB = false;
	let usesIntDiv = false;
	let usesIntRegs = false;

	// Scan opcodes for feature requirements and GLSL 1.00 compatibility.
	for (let i = 0; i < program.params.length; i++) {
		if (program.params[i].isIntReg) usesIntRegs = true;
	}
	for (let pc = 0; pc < opCount; pc++) {
		const code = ops[pc];
		if (!glsl300) {
			if (
				code === PBJOpcode.FTOB ||
				code === PBJOpcode.BTOF ||
				code === PBJOpcode.NOT ||
				code === PBJOpcode.AND ||
				code === PBJOpcode.OR ||
				code === PBJOpcode.XOR
			) {
				return null;
			}
		}
		if (code === PBJOpcode.TEXN) usesTexN = true;
		if (code === PBJOpcode.TEXB) usesTexB = true;
		if (code === PBJOpcode.DIV && (dstRegs[pc] & 0x8000)) usesIntDiv = true;
		if (
			(dstRegs[pc] & 0x8000) ||
			(srcRegs[pc] & 0x8000) ||
			code === PBJOpcode.EQU ||
			code === PBJOpcode.NEQ ||
			code === PBJOpcode.LTN ||
			code === PBJOpcode.LTE ||
			code === PBJOpcode.VEQU ||
			code === PBJOpcode.VNEQ ||
			code === PBJOpcode.ANY ||
			code === PBJOpcode.ALL
		) {
			usesIntRegs = true;
		}
	}

	// Build sorted unique texture index list.
	const texIndices: number[] = [];
	const hasTexIndex: boolean[] = [];
	for (let i = 0; i < program.textures.length; i++) {
		const idx = program.textures[i].index;
		if (!hasTexIndex[idx]) {
			hasTexIndex[idx] = true;
			texIndices.push(idx);
		}
	}
	texIndices.sort((a, b) => a - b);

	const lines: string[] = [];
	if (glsl300) {
		lines.push('#version 300 es');
	}
	lines.push('precision highp float;');
	lines.push('precision highp int;');
	if (glsl300) {
		lines.push('out vec4 _pbj_out;');
	}

	// Coordinate uniforms.
	lines.push('uniform vec2 uCoordOffset;');
	lines.push('uniform vec4 uCoordXform0;');
	lines.push('uniform vec2 uCoordXform1;');
	lines.push('uniform float uQuantize8;');

	// Texture uniforms in ascending index order.
	for (let i = 0; i < texIndices.length; i++) {
		const idx = texIndices[i];
		lines.push('uniform sampler2D uTex' + idx + ';');
		lines.push('uniform vec4 uTexRect' + idx + ';');
		lines.push('uniform vec2 uTexInvSize' + idx + ';');
	}

	// Exposed parameter uniforms.
	for (let i = 0; i < program.params.length; i++) {
		const p = program.params[i];
		lines.push('uniform ' + uniformGLSLType(p.type) + ' uP' + p.index + ';');
	}

	// Sampling helpers.
	const texFn = glsl300 ? 'texture' : 'texture2D';
	if (usesTexN || usesTexB) {
		lines.push('vec4 _pbj_fetch(sampler2D t, vec2 p, vec4 rect, vec2 invS) {');
		if (clampOOB) {
			lines.push('  vec2 cp = clamp(p, vec2(0.0), rect.zw - vec2(1.0));');
			lines.push('  return ' + texFn + '(t, (rect.xy + cp + vec2(0.5)) * invS);');
		} else {
			lines.push('  if (p.x < 0.0 || p.x >= rect.z || p.y < 0.0 || p.y >= rect.w) return vec4(0.0);');
			lines.push('  return ' + texFn + '(t, (rect.xy + p + vec2(0.5)) * invS);');
		}
		lines.push('}');
	}
	if (usesTexN) {
		lines.push('vec4 _pbj_texn(sampler2D t, vec2 uv, vec4 rect, vec2 invS) {');
		lines.push('  if (rect.z <= 0.0 || rect.w <= 0.0) return vec4(0.0);');
		lines.push('  return _pbj_fetch(t, floor(uv), rect, invS);');
		lines.push('}');
	}
	if (usesTexB) {
		lines.push('vec4 _pbj_texb(sampler2D t, vec2 uv, vec4 rect, vec2 invS) {');
		lines.push('  if (rect.z <= 0.0 || rect.w <= 0.0) return vec4(0.0);');
		lines.push('  vec2 f = uv - vec2(0.5);');
		lines.push('  vec2 p0 = floor(f);');
		lines.push('  vec2 fr = f - p0;');
		lines.push('  vec2 ifr = vec2(1.0) - fr;');
		lines.push('  return _pbj_fetch(t, p0, rect, invS) * (ifr.x * ifr.y)');
		lines.push('       + _pbj_fetch(t, p0 + vec2(1.0, 0.0), rect, invS) * (fr.x * ifr.y)');
		lines.push('       + _pbj_fetch(t, p0 + vec2(0.0, 1.0), rect, invS) * (ifr.x * fr.y)');
		lines.push('       + _pbj_fetch(t, p0 + vec2(1.0, 1.0), rect, invS) * (fr.x * fr.y);');
		lines.push('}');
	}
	if (usesIntDiv) {
		lines.push('int _pbj_idiv(int a, int b) { return b != 0 ? (a / b) : 0; }');
	}

	lines.push('void main() {');

	// Declare register banks.
	const fRegCount = program.maxFloatReg + 4;
	for (let r = 0; r < fRegCount; r++) {
		lines.push('  vec4 f' + r + ' = vec4(0.0);');
	}
	if (usesIntRegs) {
		const iRegCount = program.maxIntReg + 4;
		for (let r = 0; r < iRegCount; r++) {
			lines.push('  ivec4 i' + r + ' = ivec4(0);');
		}
	}

	// Load parameter uniforms into initial registers.
	for (let i = 0; i < program.params.length; i++) {
		const p = program.params[i];
		const u = 'uP' + p.index;
		const r = p.regIndex;
		if (p.type === PBJType.FLOAT2X2) {
			lines.push('  f' + r + ' = vec4(' + u + '[0], ' + u + '[1]);');
		} else if (p.type === PBJType.FLOAT3X3) {
			lines.push('  f' + r + '.xyz = ' + u + '[0];');
			lines.push('  f' + (r + 1) + '.xyz = ' + u + '[1];');
			lines.push('  f' + (r + 2) + '.xyz = ' + u + '[2];');
		} else if (p.type === PBJType.FLOAT4X4) {
			lines.push('  f' + r + ' = ' + u + '[0];');
			lines.push('  f' + (r + 1) + ' = ' + u + '[1];');
			lines.push('  f' + (r + 2) + ' = ' + u + '[2];');
			lines.push('  f' + (r + 3) + ' = ' + u + '[3];');
		} else {
			const swz = MASK_SWIZZLE[p.mask & 0x0F];
			if (swz.length > 0) {
				const rn = (p.isIntReg ? 'i' : 'f') + r;
				lines.push('  ' + rn + '.' + swz + ' = ' + u + ';');
			}
		}
	}

	// Initialize _OutCoord.
	const oc = program.outCoordParam;
	if (oc) {
		const ocSwz = MASK_SWIZZLE[oc.mask & 0x0F] || 'xy';
		const ocX = ocSwz.charAt(0) || 'x';
		const ocY = ocSwz.charAt(1) || 'y';
		lines.push('  vec2 _oc0 = gl_FragCoord.xy + uCoordOffset;');
		lines.push('  vec2 _oc = vec2(uCoordXform0.x * _oc0.x + uCoordXform0.z * _oc0.y + uCoordXform1.x, uCoordXform0.y * _oc0.x + uCoordXform0.w * _oc0.y + uCoordXform1.y);');
		lines.push('  f' + oc.regIndex + '.' + ocX + ' = _oc.x;');
		lines.push('  f' + oc.regIndex + '.' + ocY + ' = _oc.y;');
	}

	// Emit instructions.
	let indent = '  ';
	for (let pc = 0; pc < opCount; pc++) {
		const code = ops[pc];

		if (code === PBJOpcode.NOP) continue;

		if (code === PBJOpcode.IF) {
			const sRaw = srcRegs[pc];
			const sIsInt = (sRaw & 0x8000) !== 0;
			const cond = regExpr(sRaw, srcSwizs[pc], 1, sIsInt);
			lines.push(indent + 'if (' + cond + ' != ' + (sIsInt ? '0' : '0.0') + ') {');
			indent += '  ';
			continue;
		}
		if (code === PBJOpcode.ELSE) {
			indent = indent.slice(0, Math.max(2, indent.length - 2));
			lines.push(indent + '} else {');
			indent += '  ';
			continue;
		}
		if (code === PBJOpcode.END) {
			indent = indent.slice(0, Math.max(2, indent.length - 2));
			lines.push(indent + '}');
			continue;
		}

		const dRaw = dstRegs[pc];
		const dIsInt = (dRaw & 0x8000) !== 0;
		const dIdx = dRaw & 0x7FFF;
		const dMask = dstMasks[pc];
		const dSwz = MASK_SWIZZLE[dMask];
		const dLen = dSwz.length;
		const dRegName = (dIsInt ? 'i' : 'f') + dIdx;
		const dExpr = dRegName + '.' + dSwz;

		if (code === PBJOpcode.SET) {
			if (dLen === 0) continue;
			if (dIsInt) {
				lines.push(indent + dExpr + ' = ' + vecConst(true, dLen, constIs[pc]) + ';');
			} else {
				const lit = fmtFloat(constFs[pc]);
				if (lit === null) return null;
				const rhs = dLen === 1 ? lit : vecType(false, dLen) + '(' + lit + ')';
				lines.push(indent + dExpr + ' = ' + rhs + ';');
			}
			continue;
		}

		const sRaw = srcRegs[pc];
		const sIsInt = (sRaw & 0x8000) !== 0;
		const sIdx = sRaw & 0x7FFF;
		const sSwiz = srcSwizs[pc];

		if (code === PBJOpcode.TEXN || code === PBJOpcode.TEXB) {
			if (dLen === 0) continue;
			const tIdx = texIdxs[pc];
			const uv = regExpr(sRaw, sSwiz, 2, false);
			const fn = code === PBJOpcode.TEXN ? '_pbj_texn' : '_pbj_texb';
			if (hasTexIndex[tIdx]) {
				const call = fn + '(uTex' + tIdx + ', ' + uv + ', uTexRect' + tIdx + ', uTexInvSize' + tIdx + ')';
				lines.push(indent + dExpr + ' = ' + call + '.' + 'xyzw'.slice(0, dLen) + ';');
			} else {
				lines.push(indent + dExpr + ' = ' + vecConst(false, dLen, 0) + ';');
			}
			continue;
		}

		if (code === PBJOpcode.SEL) {
			if (dLen === 0 || !selS1Regs || !selS1Swizs || !selS2Regs || !selS2Swizs) continue;
			const cond = regExpr(sRaw, sSwiz, 1, sIsInt);
			const v1 = regExpr(selS1Regs[pc], selS1Swizs[pc], dLen, dIsInt);
			const v2 = regExpr(selS2Regs[pc], selS2Swizs[pc], dLen, dIsInt);
			lines.push(indent + dExpr + ' = (' + cond + ' != ' + (sIsInt ? '0' : '0.0') + ') ? (' + v1 + ') : (' + v2 + ');');
			continue;
		}

		const mSize = matSizes[pc];

		// Matrix MOV
		if (code === PBJOpcode.MOV && mSize > 0) {
			if (mSize === 2) {
				lines.push(indent + 'f' + dIdx + ' = f' + sIdx + ';');
			} else if (mSize === 3) {
				lines.push(indent + 'f' + dIdx + '.xyz = f' + sIdx + '.xyz;');
				lines.push(indent + 'f' + (dIdx + 1) + '.xyz = f' + (sIdx + 1) + '.xyz;');
				lines.push(indent + 'f' + (dIdx + 2) + '.xyz = f' + (sIdx + 2) + '.xyz;');
			} else {
				lines.push(indent + 'f' + dIdx + ' = f' + sIdx + ';');
				lines.push(indent + 'f' + (dIdx + 1) + ' = f' + (sIdx + 1) + ';');
				lines.push(indent + 'f' + (dIdx + 2) + ' = f' + (sIdx + 2) + ';');
				lines.push(indent + 'f' + (dIdx + 3) + ' = f' + (sIdx + 3) + ';');
			}
			continue;
		}

		if (code === PBJOpcode.MMMUL) {
			if (mSize === 2) {
				lines.push(indent + '{ mat2 _m = mat2(f' + dIdx + '.xy, f' + dIdx + '.zw) * mat2(f' + sIdx + '.xy, f' + sIdx + '.zw); f' + dIdx + ' = vec4(_m[0], _m[1]); }');
			} else if (mSize === 3) {
				lines.push(indent + '{ mat3 _m = mat3(f' + dIdx + '.xyz, f' + (dIdx + 1) + '.xyz, f' + (dIdx + 2) + '.xyz) * mat3(f' + sIdx + '.xyz, f' + (sIdx + 1) + '.xyz, f' + (sIdx + 2) + '.xyz); f' + dIdx + '.xyz = _m[0]; f' + (dIdx + 1) + '.xyz = _m[1]; f' + (dIdx + 2) + '.xyz = _m[2]; }');
			} else {
				lines.push(indent + '{ mat4 _m = mat4(f' + dIdx + ', f' + (dIdx + 1) + ', f' + (dIdx + 2) + ', f' + (dIdx + 3) + ') * mat4(f' + sIdx + ', f' + (sIdx + 1) + ', f' + (sIdx + 2) + ', f' + (sIdx + 3) + '); f' + dIdx + ' = _m[0]; f' + (dIdx + 1) + ' = _m[1]; f' + (dIdx + 2) + ' = _m[2]; f' + (dIdx + 3) + ' = _m[3]; }');
			}
			continue;
		}

		if (code === PBJOpcode.VMMUL || code === PBJOpcode.MVMUL) {
			const n = mSize || dLen;
			const vSwz = dSwz.slice(0, n);
			const vExpr = 'f' + dIdx + '.' + vSwz;
			let matExpr: string;
			if (n === 2) {
				matExpr = 'mat2(f' + sIdx + '.xy, f' + sIdx + '.zw)';
			} else if (n === 3) {
				matExpr = 'mat3(f' + sIdx + '.xyz, f' + (sIdx + 1) + '.xyz, f' + (sIdx + 2) + '.xyz)';
			} else {
				matExpr = 'mat4(f' + sIdx + ', f' + (sIdx + 1) + ', f' + (sIdx + 2) + ', f' + (sIdx + 3) + ')';
			}
			if (code === PBJOpcode.VMMUL) {
				lines.push(indent + vExpr + ' = ' + vExpr + ' * ' + matExpr + ';');
			} else {
				lines.push(indent + vExpr + ' = ' + matExpr + ' * ' + vExpr + ';');
			}
			continue;
		}

		if (dLen === 0) continue;
		const dCh0 = dRegName + '.' + dSwz.charAt(0);

		// Vector reduction / cross / comparison ops.
		if (code === PBJOpcode.NORM) {
			const n = srcLens[pc];
			const sv = regExpr(sRaw, sSwiz, n, false);
			const vt = vecType(false, n);
			const dotExpr = n === 1 ? '(_nv * _nv)' : 'dot(_nv, _nv)';
			const resExpr = dLen === n ? '_nr' : padVec('_nr', n, dLen, false);
			lines.push(indent + '{ ' + vt + ' _nv = ' + sv + '; float _nl = ' + dotExpr + '; ' + vt + ' _nr = _nl > 0.0 ? _nv * inversesqrt(_nl) : ' + vecConst(false, n, 0) + '; ' + dExpr + ' = ' + resExpr + '; }');
			continue;
		}
		if (code === PBJOpcode.LEN) {
			const n = srcLens[pc];
			const sv = regExpr(sRaw, sSwiz, n, false);
			lines.push(indent + dCh0 + ' = ' + (n === 1 ? 'abs(' + sv + ')' : 'length(' + sv + ')') + ';');
			continue;
		}
		if (code === PBJOpcode.DIST) {
			const sv = regExpr(sRaw, sSwiz, dLen, false);
			lines.push(indent + dCh0 + ' = ' + (dLen === 1 ? 'abs(' + dCh0 + ' - ' + sv + ')' : 'distance(' + dExpr + ', ' + sv + ')') + ';');
			continue;
		}
		if (code === PBJOpcode.DOT) {
			const sv = regExpr(sRaw, sSwiz, dLen, false);
			lines.push(indent + dCh0 + ' = ' + (dLen === 1 ? '(' + dCh0 + ' * ' + sv + ')' : 'dot(' + dExpr + ', ' + sv + ')') + ';');
			continue;
		}
		if (code === PBJOpcode.CROSS) {
			const sv = regExpr(sRaw, sSwiz, 3, false);
			lines.push(indent + dExpr + ' = cross(' + dExpr + ', ' + sv + ');');
			continue;
		}
		if (code === PBJOpcode.EQU || code === PBJOpcode.NEQ || code === PBJOpcode.LTN || code === PBJOpcode.LTE) {
			const cmpInt = dIsInt && sIsInt;
			const a = cmpInt ? dCh0 : (dIsInt ? 'float(' + dCh0 + ')' : dCh0);
			const b = regExpr(sRaw, sSwiz, 1, cmpInt);
			const opStr = code === PBJOpcode.EQU ? '==' : (code === PBJOpcode.NEQ ? '!=' : (code === PBJOpcode.LTN ? '<' : '<='));
			lines.push(indent + 'i0.x = (' + a + ' ' + opStr + ' ' + b + ') ? 1 : 0;');
			continue;
		}
		if (code === PBJOpcode.VEQU || code === PBJOpcode.VNEQ) {
			const cmpInt = dIsInt && sIsInt;
			const a = cmpInt ? dExpr : (dIsInt ? vecType(false, dLen) + '(' + dExpr + ')' : dExpr);
			const b = regExpr(sRaw, sSwiz, dLen, cmpInt);
			const opStr = code === PBJOpcode.VEQU ? '==' : '!=';
			lines.push(indent + 'i0.x = (' + a + ' ' + opStr + ' ' + b + ') ? 1 : 0;');
			continue;
		}
		if (code === PBJOpcode.ANY || code === PBJOpcode.ALL) {
			const sv = regExpr(sRaw, sSwiz, dLen, sIsInt);
			if (dLen === 1) {
				lines.push(indent + dCh0 + ' = (' + sv + ' != ' + (sIsInt ? '0' : '0.0') + ') ? 1 : 0;');
			} else {
				const fn = code === PBJOpcode.ANY ? 'any' : 'all';
				lines.push(indent + dCh0 + ' = ' + fn + '(notEqual(' + sv + ', ' + vecConst(sIsInt, dLen, 0) + ')) ? 1 : 0;');
			}
			continue;
		}

		// Component-wise ops.
		if (dIsInt) {
			const svInt = regExpr(sRaw, sSwiz, dLen, true);
			const svFloat = regExpr(sRaw, sSwiz, dLen, false);
			switch (code) {
				case PBJOpcode.ADD: lines.push(indent + dExpr + ' += ' + svInt + ';'); break;
				case PBJOpcode.SUB: lines.push(indent + dExpr + ' -= ' + svInt + ';'); break;
				case PBJOpcode.MUL: lines.push(indent + dExpr + ' *= ' + svInt + ';'); break;
				case PBJOpcode.DIV: {
					if (dLen === 1) {
						lines.push(indent + dExpr + ' = _pbj_idiv(' + dExpr + ', ' + svInt + ');');
					} else {
						const parts: string[] = [];
						for (let k = 0; k < dLen; k++) {
							const c = dSwz.charAt(k);
							const sc = COMP_CHARS[(sSwiz >>> (6 - k * 2)) & 3];
							const rhs = sIsInt ? ('i' + sIdx + '.' + sc) : ('int(f' + sIdx + '.' + sc + ')');
							parts.push('_pbj_idiv(' + dRegName + '.' + c + ', ' + rhs + ')');
						}
						lines.push(indent + dExpr + ' = ' + vecType(true, dLen) + '(' + parts.join(', ') + ');');
					}
					break;
				}
				case PBJOpcode.MOV:
				case PBJOpcode.ITOB:
				case PBJOpcode.BTOI:
					lines.push(indent + dExpr + ' = ' + svInt + ';');
					break;
				case PBJOpcode.FTOI:
					lines.push(indent + dExpr + ' = ' + vecType(true, dLen) + '(floor(' + svFloat + ' + ' + vecConst(false, dLen, 0.5) + '));');
					break;
				case PBJOpcode.FTOB:
					lines.push(indent + dExpr + ' = floatBitsToInt(' + svFloat + ');');
					break;
				case PBJOpcode.NOT:
					lines.push(indent + dExpr + ' = ~(' + svInt + ');');
					break;
				case PBJOpcode.AND:
					lines.push(indent + dExpr + ' &= ' + svInt + ';');
					break;
				case PBJOpcode.OR:
					lines.push(indent + dExpr + ' |= ' + svInt + ';');
					break;
				case PBJOpcode.XOR:
					lines.push(indent + dExpr + ' ^= ' + svInt + ';');
					break;
				default:
					return null;
			}
		} else {
			const sv = regExpr(sRaw, sSwiz, dLen, false);
			switch (code) {
				case PBJOpcode.ADD: lines.push(indent + dExpr + ' += ' + sv + ';'); break;
				case PBJOpcode.SUB: lines.push(indent + dExpr + ' -= ' + sv + ';'); break;
				case PBJOpcode.MUL: lines.push(indent + dExpr + ' *= ' + sv + ';'); break;
				case PBJOpcode.RCP: lines.push(indent + dExpr + ' = ' + vecConst(false, dLen, 1) + ' / ' + sv + ';'); break;
				case PBJOpcode.DIV: lines.push(indent + dExpr + ' /= ' + sv + ';'); break;
				case PBJOpcode.ATAN2: lines.push(indent + dExpr + ' = atan(' + dExpr + ', ' + sv + ');'); break;
				case PBJOpcode.POW: lines.push(indent + dExpr + ' = pow(' + dExpr + ', ' + sv + ');'); break;
				case PBJOpcode.MOD: lines.push(indent + dExpr + ' = mod(' + dExpr + ', ' + sv + ');'); break;
				case PBJOpcode.MIN: lines.push(indent + dExpr + ' = min(' + dExpr + ', ' + sv + ');'); break;
				case PBJOpcode.MAX: lines.push(indent + dExpr + ' = max(' + dExpr + ', ' + sv + ');'); break;
				case PBJOpcode.STEP: lines.push(indent + dExpr + ' = step(' + sv + ', ' + dExpr + ');'); break;
				case PBJOpcode.SIN: lines.push(indent + dExpr + ' = sin(' + sv + ');'); break;
				case PBJOpcode.COS: lines.push(indent + dExpr + ' = cos(' + sv + ');'); break;
				case PBJOpcode.TAN: lines.push(indent + dExpr + ' = tan(' + sv + ');'); break;
				case PBJOpcode.ASIN: lines.push(indent + dExpr + ' = asin(' + sv + ');'); break;
				case PBJOpcode.ACOS: lines.push(indent + dExpr + ' = acos(' + sv + ');'); break;
				case PBJOpcode.ATAN: lines.push(indent + dExpr + ' = atan(' + sv + ');'); break;
				case PBJOpcode.EXP: lines.push(indent + dExpr + ' = exp(' + sv + ');'); break;
				case PBJOpcode.EXP2: lines.push(indent + dExpr + ' = exp2(' + sv + ');'); break;
				case PBJOpcode.LOG: lines.push(indent + dExpr + ' = log(' + sv + ');'); break;
				case PBJOpcode.LOG2: lines.push(indent + dExpr + ' = log2(' + sv + ');'); break;
				case PBJOpcode.SQR: lines.push(indent + dExpr + ' = sqrt(' + sv + ');'); break;
				case PBJOpcode.RSQR: lines.push(indent + dExpr + ' = inversesqrt(' + sv + ');'); break;
				case PBJOpcode.ABS: lines.push(indent + dExpr + ' = abs(' + sv + ');'); break;
				case PBJOpcode.SIGN: lines.push(indent + dExpr + ' = sign(' + sv + ');'); break;
				case PBJOpcode.FLOOR: lines.push(indent + dExpr + ' = floor(' + sv + ');'); break;
				case PBJOpcode.CEIL: lines.push(indent + dExpr + ' = ceil(' + sv + ');'); break;
				case PBJOpcode.FRACT: lines.push(indent + dExpr + ' = fract(' + sv + ');'); break;
				case PBJOpcode.MOV:
				case PBJOpcode.ITOF:
					lines.push(indent + dExpr + ' = ' + sv + ';');
					break;
				case PBJOpcode.BTOF:
					lines.push(indent + dExpr + ' = intBitsToFloat(' + regExpr(sRaw, sSwiz, dLen, true) + ');');
					break;
				default:
					return null;
			}
		}
	}

	// Write output pixel.
	const outP = program.outParam;
	const outCh = pbjTypeComponentCount(outP.type) || 4;
	const outSwz = MASK_SWIZZLE[outP.mask & 0x0F];
	const outReg = 'f' + outP.regIndex;
	let outVec: string;
	if (outCh >= 4) {
		outVec = outReg + '.' + outSwz.slice(0, 4);
	} else if (outCh === 3) {
		outVec = 'vec4(' + outReg + '.' + outSwz.slice(0, 3) + ', 1.0)';
	} else if (outCh === 2) {
		outVec = 'vec4(' + outReg + '.' + outSwz.slice(0, 2) + ', 0.0, 1.0)';
	} else {
		outVec = 'vec4(' + outReg + '.' + (outSwz.charAt(0) || 'x') + ', 0.0, 0.0, 1.0)';
	}
	lines.push('  vec4 _res = ' + outVec + ';');
	lines.push('  if (uQuantize8 > 0.5) _res = floor(clamp(_res, 0.0, 1.0) * 255.0 + 0.5) / 255.0;');
	lines.push('  ' + (glsl300 ? '_pbj_out' : 'gl_FragColor') + ' = _res;');
	lines.push('}');

	return {
		fragment: lines.join('\n') + '\n',
		glsl300,
		clampOOB,
		textures: texIndices,
	};
}
