// Compiles a PBJ program to a JavaScript function with the same results as PBJEvaluator.
import { PBJParamBinding } from './PBJEvaluator';
import { PBJOpcode, PBJParam, PBJProgram, PBJType, pbjTypeComponentCount } from './PBJParser';

// Input pixels, packed unless rgba is set.
export interface PBJJitInput {
	data: Float64Array | Float32Array;
	width: number;
	height: number;
	rgba?: boolean;
}

type JitFn = (w: number, h: number, base: Float64Array, inputs: PBJJitInput[], out: Float64Array | Float32Array) => void;

export interface PBJJitKernel {
	fn: JitFn;
	base: Float64Array;
	// Estimated work per pixel.
	cost: number;
}

const MASK: number[][] = [];
for (let m = 0; m < 16; m++) {
	const ch: number[] = [];
	if (m & 8) ch.push(0);
	if (m & 4) ch.push(1);
	if (m & 2) ch.push(2);
	if (m & 1) ch.push(3);
	MASK.push(ch);
}

const _bits = new ArrayBuffer(4);
const _bitsF = new Float32Array(_bits);
const _bitsI = new Int32Array(_bits);
function f2b(f: number): number { _bitsF[0] = f; return _bitsI[0]; }
function b2f(i: number): number { _bitsI[0] = i; return _bitsF[0]; }

function isInt(r: number): boolean { return (r & 0x8000) !== 0; }
function reg(r: number, c: number): string { return (isInt(r) ? 'i' : 'f') + ((r & 0x7FFF) * 4 + c); }
function sw(s: number, k: number): number { return (s >>> (6 - k * 2)) & 3; }
function lit(v: number): string {
	if (v !== v) return 'NaN';
	if (v === Infinity) return 'Infinity';
	if (v === -Infinity) return '-Infinity';
	if (v === 0 && 1 / v < 0) return '-0';
	return '(' + v + ')';
}

const UNARY: { [op: number]: string } = {};
UNARY[PBJOpcode.SIN] = 'sin';
UNARY[PBJOpcode.COS] = 'cos';
UNARY[PBJOpcode.TAN] = 'tan';
UNARY[PBJOpcode.ASIN] = 'asin';
UNARY[PBJOpcode.ACOS] = 'acos';
UNARY[PBJOpcode.ATAN] = 'atan';
UNARY[PBJOpcode.EXP] = 'exp';
UNARY[PBJOpcode.LOG] = 'log';
UNARY[PBJOpcode.LOG2] = 'log2';

function floatExpr(op: number, d: string, s: string): string | null {
	switch (op) {
		case PBJOpcode.ADD: return d + '+' + s;
		case PBJOpcode.SUB: return d + '-' + s;
		case PBJOpcode.MUL: return d + '*' + s;
		case PBJOpcode.DIV: return d + '/' + s;
		case PBJOpcode.RCP: return '1/' + s;
		case PBJOpcode.ATAN2: return 'M.atan2(' + d + ',' + s + ')';
		case PBJOpcode.POW: return 'M.pow(' + d + ',' + s + ')';
		case PBJOpcode.MOD: return d + '-' + s + '*M.floor(' + d + '/' + s + ')';
		case PBJOpcode.MIN: return 'M.min(' + d + ',' + s + ')';
		case PBJOpcode.MAX: return 'M.max(' + d + ',' + s + ')';
		case PBJOpcode.STEP: return d + '>=' + s + '?1:0';
		case PBJOpcode.EXP2: return 'M.pow(2,' + s + ')';
		case PBJOpcode.SQR: return 'M.sqrt(' + s + ')';
		case PBJOpcode.RSQR: return '1/M.sqrt(' + s + ')';
		case PBJOpcode.ABS: return 'M.abs(' + s + ')';
		case PBJOpcode.SIGN: return s + '>0?1:(' + s + '<0?-1:0)';
		case PBJOpcode.FLOOR: return 'M.floor(' + s + ')';
		case PBJOpcode.CEIL: return 'M.ceil(' + s + ')';
		case PBJOpcode.FRACT: return s + '-M.floor(' + s + ')';
		case PBJOpcode.MOV:
		case PBJOpcode.ITOF: return s;
		case PBJOpcode.BTOF: return 'b2f(' + s + '|0)';
	}
	return UNARY[op] ? 'M.' + UNARY[op] + '(' + s + ')' : null;
}

function intExpr(op: number, d: string, s: string): string | null {
	const si = '(' + s + '|0)';
	switch (op) {
		case PBJOpcode.ADD: return '(' + d + '+' + si + ')|0';
		case PBJOpcode.SUB: return '(' + d + '-' + si + ')|0';
		case PBJOpcode.MUL: return 'M.imul(' + d + ',' + si + ')';
		case PBJOpcode.DIV: return si + '!==0?((' + d + '/' + si + ')|0):0';
		case PBJOpcode.MOV:
		case PBJOpcode.ITOB:
		case PBJOpcode.BTOI: return si;
		case PBJOpcode.FTOI: return 'M.round(' + s + ')|0';
		case PBJOpcode.FTOB: return 'f2b(' + s + ')';
		case PBJOpcode.NOT: return '~' + si;
		case PBJOpcode.AND: return d + '&' + si;
		case PBJOpcode.OR: return d + '|' + si;
		case PBJOpcode.XOR: return d + '^' + si;
	}
	return null;
}

function isHeavy(op: number): boolean {
	return !!UNARY[op] || op === PBJOpcode.ATAN2 || op === PBJOpcode.POW || op === PBJOpcode.EXP2;
}

function isMatrix(t: number): boolean {
	return t === PBJType.FLOAT2X2 || t === PBJType.FLOAT3X3 || t === PBJType.FLOAT4X4;
}

function build(p: PBJProgram): PBJJitKernel | null {
	// Very large kernels are slow to compile.
	if (p.opCount > 1000) return null;
	const outCh = pbjTypeComponentCount(p.outParam.type) || 4;
	const outMask = MASK[p.outParam.mask & 15];
	if (outCh > 4 || outMask.length < outCh || p.outParam.isIntReg) return null;
	const intBase = (p.maxFloatReg + 4) * 4;
	const used: { [name: string]: number } = {};
	const names: string[] = [];
	const R = (r: number, c: number): string => {
		const n = reg(r, c);
		if (used[n] === undefined) {
			used[n] = (isInt(r) ? intBase : 0) + (r & 0x7FFF) * 4 + c;
			names.push(n);
		}
		return n;
	};

	const body: string[] = [];
	let cost = 4;
	let depth = 0;
	const texUsed: number[] = [];
	const texCh: number[] = [];
	for (const t of p.textures) texCh[t.index] = t.channels;

	// Assign several registers at once, safe under aliasing.
	const assign = (dst: string[], src: string[], wrap: boolean) => {
		// Only stage when a later source reads an earlier destination.
		let multi = false;
		for (let k = 1; k < dst.length && !multi; k++) {
			for (let j = 0; j < k; j++) {
				if (src[k].indexOf(dst[j]) >= 0) { multi = true; break; }
			}
		}
		for (let k = 0; k < dst.length; k++) {
			const e = wrap ? 'F(' + src[k] + ')' : src[k];
			body.push((multi ? 't' + k : dst[k]) + '=' + e + ';');
		}
		if (multi) for (let k = 0; k < dst.length; k++) body.push(dst[k] + '=t' + k + ';');
	};

	for (let pc = 0; pc < p.opCount; pc++) {
		const op = p.op[pc];
		const dr = p.dstReg[pc], sr = p.srcReg[pc], ss = p.srcSwizzle[pc];
		const dI = isInt(dr), sI = isInt(sr);
		cost++;
		if (op === PBJOpcode.NOP) continue;
		if (op === PBJOpcode.IF) { body.push('if(' + R(sr, sw(ss, 0)) + '!==0){'); depth++; continue; }
		if (op === PBJOpcode.ELSE) { if (!depth) return null; body.push('}else{'); continue; }
		if (op === PBJOpcode.END) { if (!depth) return null; body.push('}'); depth--; continue; }

		const mask = MASK[p.dstMask[pc]];
		if (!mask) return null;
		const n = mask.length;
		const D = mask.map(c => R(dr, c));
		const S = (k: number) => R(sr, sw(ss, k));
		const fb = (c: number) => R(dr & 0x7FFF, c);
		const fs = (k: number) => R(sr & 0x7FFF, sw(ss, k));
		const fd = (k: number) => fb(mask[k]);

		switch (op) {
			case PBJOpcode.SET:
				for (const d of D) body.push(d + '=' + lit(dI ? p.constI[pc] : p.constF[pc]) + ';');
				continue;
			case PBJOpcode.TEXN: {
				const ti = p.texIdx[pc];
				if (!(texCh[ti] >= 1 && texCh[ti] <= 4)) return null;
				if (texUsed.indexOf(ti) < 0) texUsed.push(ti);
				cost += 3;
				const u = fs(0), v = fs(1);
				// NaN coordinates must return NaN, as in the interpreter.
				const nan = D.map((_, k) => fd(k) + '=NaN;').join('');
				body.push('if(' + u + '!==' + u + '||' + v + '!==' + v + '){' + nan + '}else{');
				body.push('x=M.min(M.max(' + u + ',0),w' + ti + '-1)|0;y=M.min(M.max(' + v + ',0),h' + ti + '-1)|0;');
				body.push('o=(y*w' + ti + '+x)*s' + ti + ';');
				for (let k = 0; k < n; k++) {
					body.push(fd(k) + '=' + (k < texCh[ti] ? 'F(d' + ti + '[o+' + k + '])' : (k === 3 ? '1' : '0')) + ';');
				}
				body.push('}');
				continue;
			}
			case PBJOpcode.SEL: {
				const c = S(0);
				const r1 = p.selSrc1Reg[pc], r2 = p.selSrc2Reg[pc];
				const conv = (e: string, r: number) => dI ? (isInt(r) ? e : '(' + e + '|0)') : e;
				assign(D, mask.map((_, k) => c + '!==0?' + conv(R(r1, sw(p.selSrc1Swiz[pc], k)), r1) + ':' +
					conv(R(r2, sw(p.selSrc2Swiz[pc], k)), r2)), !dI);
				continue;
			}
			case PBJOpcode.NORM:
			case PBJOpcode.LEN: {
				const m = p.srcLen[pc];
				if (m > 4 || !n) return null;
				const v: string[] = [];
				for (let k = 0; k < m; k++) v.push(fs(k));
				body.push('s=' + (m ? v.map(e => e + '*' + e).join('+') : '0') + ';');
				if (op === PBJOpcode.LEN) {
					body.push(fd(0) + '=F(M.sqrt(s));');
				} else {
					if (n > m) return null;
					for (let k = 0; k < n; k++) body.push('t' + k + '=' + v[k] + ';');
					body.push('s=s>0?1/M.sqrt(s):0;');
					for (let k = 0; k < n; k++) body.push(fd(k) + '=F(t' + k + '*s);');
				}
				continue;
			}
			case PBJOpcode.DOT:
			case PBJOpcode.DIST: {
				if (!n) return null;
				const terms = mask.map((_, k) => op === PBJOpcode.DOT ? fd(k) + '*' + fs(k) :
					'(' + fd(k) + '-' + fs(k) + ')*(' + fd(k) + '-' + fs(k) + ')');
				body.push(fd(0) + '=F(' + (op === PBJOpcode.DOT ? terms.join('+') : 'M.sqrt(' + terms.join('+') + ')') + ');');
				continue;
			}
			case PBJOpcode.CROSS: {
				if (n < 3) return null;
				const a = [fd(0), fd(1), fd(2)], b = [fs(0), fs(1), fs(2)];
				assign(a, [a[1] + '*' + b[2] + '-' + a[2] + '*' + b[1], a[2] + '*' + b[0] + '-' + a[0] + '*' + b[2],
					a[0] + '*' + b[1] + '-' + a[1] + '*' + b[0]], true);
				continue;
			}
			case PBJOpcode.EQU:
			case PBJOpcode.NEQ:
			case PBJOpcode.LTN:
			case PBJOpcode.LTE: {
				if (!n) return null;
				const cmp = op === PBJOpcode.EQU ? '===' : op === PBJOpcode.NEQ ? '!==' : op === PBJOpcode.LTN ? '<' : '<=';
				body.push(R(0x8000, 0) + '=' + D[0] + cmp + S(0) + '?1:0;');
				continue;
			}
			case PBJOpcode.VEQU:
			case PBJOpcode.VNEQ: {
				const eq = op === PBJOpcode.VEQU;
				const terms = D.map((d, k) => d + (eq ? '===' : '!==') + S(k));
				body.push(R(0x8000, 0) + '=' + (n ? ('(' + terms.join(eq ? '&&' : '||') + ')?1:0;') : (eq ? '1;' : '0;')));
				continue;
			}
			case PBJOpcode.ANY:
			case PBJOpcode.ALL: {
				if (!n) return null;
				const any = op === PBJOpcode.ANY;
				const terms = mask.map((_, k) => S(k) + '!==0');
				body.push(R(dr | 0x8000, mask[0]) + '=(' + terms.join(any ? '||' : '&&') + ')?1:0;');
				continue;
			}
		}
		if (op === PBJOpcode.MOV && p.matSize[pc] > 0) return null;
		if (!n) continue;
		if (isHeavy(op)) cost += 8 * n;

		// The interpreter stages sources in a Float32Array.
		const src: string[] = [];
		for (let k = 0; k < n; k++) {
			const s = sI ? 'F(' + S(k) + ')' : S(k);
			const e = dI ? intExpr(op, D[k], s) : floatExpr(op, D[k], s);
			if (e === null) return null;
			src.push(e);
		}
		const copy = !dI && !sI && (op === PBJOpcode.MOV || op === PBJOpcode.ITOF);
		assign(D, src, !dI && !copy);
	}
	if (depth) return null;

	const head: string[] = [];
	for (const t of p.params) {
		if (isMatrix(t.type)) return null;
	}
	const oc = p.outCoordParam;
	if (oc) {
		if (oc.isIntReg) return null;
		const ch = MASK[oc.mask & 15];
		head.push(R(oc.regIndex, ch.length > 0 ? ch[0] : 0) + '=F(px+0.5);');
		head.push(R(oc.regIndex, ch.length > 1 ? ch[1] : 1) + '=cy;');
	}
	const tail = outMask.slice(0, outCh).map(c => 'out[q++]=' + R(p.outParam.regIndex, c) + ';');

	const paramRegs: { [name: string]: boolean } = {};
	for (const t of p.params) {
		for (const c of MASK[t.mask & 15]) paramRegs[reg(t.isIntReg ? t.regIndex | 0x8000 : t.regIndex, c)] = true;
	}
	const decl = names.map(nm => 'var ' + nm + '=' + (paramRegs[nm] ? 'base[' + used[nm] + ']' : '0') + ';');
	const tex = texUsed.map(i => 'var d' + i + '=inp[' + i + '].data,w' + i + '=inp[' + i + '].width,h' + i + '=inp[' + i + '].height,s' + i + '=inp[' + i + '].rgba?4:' + texCh[i] + ';');

	const src = 'var M=Math,F=Math.fround,q=0,x=0,y=0,o=0,s=0,t0=0,t1=0,t2=0,t3=0;\n' + tex.join('\n') +
		'\nfor(var py=0;py<h;py++){var cy=F(py+0.5);for(var px=0;px<w;px++){\n' +
		decl.join('\n') + '\n' + head.join('\n') + '\n' + body.join('\n') + '\n' + tail.join('\n') + '\n}}';
	try {
		const make = new Function('f2b', 'b2f', 'return function(w,h,base,inp,out){' + src + '};');
		return { fn: make(f2b, b2f), base: new Float64Array(intBase + (p.maxIntReg + 4) * 4), cost };
	} catch (e) {
		return null;
	}
}

export function getPBJJit(p: PBJProgram): PBJJitKernel | null {
	const holder = p as PBJProgram & { _jit?: PBJJitKernel | null };
	if (holder._jit === undefined) holder._jit = build(p);
	return holder._jit;
}

function loadParam(base: Float64Array, off: number, param: PBJParam, values: number[]): void {
	if (!values || values.length === 0) return;
	const ch = MASK[param.mask & 15];
	const n = Math.min(ch.length, values.length);
	const isBool = param.type >= PBJType.BOOL && param.type <= PBJType.BOOL4;
	for (let k = 0; k < n; k++) {
		const v = values[k];
		base[off + ch[k]] = param.isIntReg ? (isBool ? (v ? 1 : 0) : (v | 0)) : Math.fround(+v);
	}
}

export function runPBJJit(p: PBJProgram, k: PBJJitKernel, params: PBJParamBinding[], inputs: PBJJitInput[],
	w: number, h: number, out: Float64Array | Float32Array): void {
	const intBase = (p.maxFloatReg + 4) * 4;
	k.base.fill(0);
	for (let i = 0; i < params.length; i++) {
		const param = params[i].param;
		loadParam(k.base, (param.isIntReg ? intBase : 0) + param.regIndex * 4, param, params[i].values);
	}
	k.fn(w, h, k.base, inputs, out);
}
