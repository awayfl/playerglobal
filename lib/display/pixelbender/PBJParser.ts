// Pixel Bender (PBJ v1) binary parser.

export const enum PBJType {
	FLOAT = 0x01,
	FLOAT2 = 0x02,
	FLOAT3 = 0x03,
	FLOAT4 = 0x04,
	FLOAT2X2 = 0x05,
	FLOAT3X3 = 0x06,
	FLOAT4X4 = 0x07,
	INT = 0x08,
	INT2 = 0x09,
	INT3 = 0x0A,
	INT4 = 0x0B,
	STRING = 0x0C,
	BOOL = 0x0D,
	BOOL2 = 0x0E,
	BOOL3 = 0x0F,
	BOOL4 = 0x10,
}

export const enum PBJOpcode {
	NOP = 0x00,
	ADD = 0x01,
	SUB = 0x02,
	MUL = 0x03,
	RCP = 0x04,
	DIV = 0x05,
	ATAN2 = 0x06,
	POW = 0x07,
	MOD = 0x08,
	MIN = 0x09,
	MAX = 0x0A,
	STEP = 0x0B,
	SIN = 0x0C,
	COS = 0x0D,
	TAN = 0x0E,
	ASIN = 0x0F,
	ACOS = 0x10,
	ATAN = 0x11,
	EXP = 0x12,
	EXP2 = 0x13,
	LOG = 0x14,
	LOG2 = 0x15,
	SQR = 0x16,
	RSQR = 0x17,
	ABS = 0x18,
	SIGN = 0x19,
	FLOOR = 0x1A,
	CEIL = 0x1B,
	FRACT = 0x1C,
	MOV = 0x1D,
	FTOI = 0x1E,
	ITOF = 0x1F,
	MMMUL = 0x20,
	VMMUL = 0x21,
	MVMUL = 0x22,
	NORM = 0x23,
	LEN = 0x24,
	DIST = 0x25,
	DOT = 0x26,
	CROSS = 0x27,
	EQU = 0x28,
	NEQ = 0x29,
	LTN = 0x2A,
	LTE = 0x2B,
	NOT = 0x2C,
	AND = 0x2D,
	OR = 0x2E,
	XOR = 0x2F,
	TEXN = 0x30,
	TEXB = 0x31,
	SET = 0x32,
	SEL = 0x33,
	IF = 0x34,
	ELSE = 0x35,
	END = 0x36,
	FTOB = 0x37,
	BTOF = 0x38,
	ITOB = 0x39,
	BTOI = 0x3A,
	VEQU = 0x3B,
	VNEQ = 0x3C,
	ANY = 0x3D,
	ALL = 0x3E,
}

export interface PBJMetaEntry {
	key: string;
	type: number;
	value: string | number[];
}

export interface PBJParam {
	name: string;
	qualifier: number; // 1 = in, 2 = out
	type: number;
	regIndex: number;
	isIntReg: boolean;
	mask: number; // high nibble for vectors, 2/3/4 for matrices
	meta: PBJMetaEntry[];
	index: number; // 0-based exposed param index, -1 for _OutCoord / out
}

export interface PBJTexture {
	name: string;
	index: number;
	channels: number;
}

export interface PBJProgram {
	version: number;
	name: string;
	meta: PBJMetaEntry[];
	params: PBJParam[];
	outCoordParam: PBJParam | null;
	outParam: PBJParam;
	textures: PBJTexture[];
	maxFloatReg: number;
	maxIntReg: number;
	opCount: number;
	op: Uint8Array;
	dstReg: Uint16Array;
	dstMask: Uint8Array;
	matSize: Uint8Array;
	srcLen: Uint8Array;
	srcReg: Uint16Array;
	srcSwizzle: Uint8Array;
	texIdx: Uint8Array;
	constF: Float32Array;
	constI: Int32Array;
	selSrc1Reg: Uint16Array | null;
	selSrc1Swiz: Uint8Array | null;
	selSrc2Reg: Uint16Array | null;
	selSrc2Swiz: Uint8Array | null;
}

export function pbjTypeName(t: number): string {
	switch (t) {
		case PBJType.FLOAT: return 'float';
		case PBJType.FLOAT2: return 'float2';
		case PBJType.FLOAT3: return 'float3';
		case PBJType.FLOAT4: return 'float4';
		case PBJType.FLOAT2X2: return 'matrix2x2';
		case PBJType.FLOAT3X3: return 'matrix3x3';
		case PBJType.FLOAT4X4: return 'matrix4x4';
		case PBJType.INT: return 'int';
		case PBJType.INT2: return 'int2';
		case PBJType.INT3: return 'int3';
		case PBJType.INT4: return 'int4';
		case PBJType.BOOL: return 'bool';
		case PBJType.BOOL2: return 'bool2';
		case PBJType.BOOL3: return 'bool3';
		case PBJType.BOOL4: return 'bool4';
		default: return 'float';
	}
}

export function pbjTypeComponentCount(t: number): number {
	switch (t) {
		case PBJType.FLOAT:
		case PBJType.INT:
		case PBJType.BOOL: return 1;
		case PBJType.FLOAT2:
		case PBJType.INT2:
		case PBJType.BOOL2: return 2;
		case PBJType.FLOAT3:
		case PBJType.INT3:
		case PBJType.BOOL3: return 3;
		case PBJType.FLOAT4:
		case PBJType.INT4:
		case PBJType.BOOL4:
		case PBJType.FLOAT2X2: return 4;
		case PBJType.FLOAT3X3: return 9;
		case PBJType.FLOAT4X4: return 16;
		default: return 0;
	}
}

export function pbjTypeIsFloat(t: number): boolean {
	return t >= PBJType.FLOAT && t <= PBJType.FLOAT4X4;
}

export class PBJParseError extends Error {
	constructor(message: string) {
		super(message);
	}
}

export function parsePBJ(bytes: Uint8Array): PBJProgram {
	if (!bytes || bytes.length === 0) {
		throw new PBJParseError('Empty PBJ bytecode');
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const len = bytes.length;
	let pos = 0;

	const need = (n: number): void => {
		if (pos + n > len) {
			throw new PBJParseError('Unexpected end of PBJ bytecode');
		}
	};

	const readU8 = (): number => {
		need(1);
		return bytes[pos++];
	};

	const readU16LE = (): number => {
		need(2);
		const v = view.getUint16(pos, true);
		pos += 2;
		return v;
	};

	const readI16LE = (): number => {
		need(2);
		const v = view.getInt16(pos, true);
		pos += 2;
		return v;
	};

	const readI32LE = (): number => {
		need(4);
		const v = view.getInt32(pos, true);
		pos += 4;
		return v;
	};

	const readF32BE = (): number => {
		need(4);
		const v = view.getFloat32(pos, false);
		pos += 4;
		return v;
	};

	const readCString = (): string => {
		let end = pos;
		while (end < len && bytes[end] !== 0) {
			end++;
		}
		if (end >= len) {
			throw new PBJParseError('Unterminated string in PBJ');
		}
		let s = '';
		for (let i = pos; i < end; i++) {
			s += String.fromCharCode(bytes[i]);
		}
		pos = end + 1;
		return s;
	};

	const readMeta = (): PBJMetaEntry => {
		const type = readU8();
		const key = readCString();
		if (type === PBJType.STRING) {
			return { key, type, value: readCString() };
		}
		const count = pbjTypeComponentCount(type);
		if (count === 0) {
			throw new PBJParseError('Invalid PBJ metadata type: ' + type);
		}
		const vals: number[] = new Array(count);
		if (pbjTypeIsFloat(type)) {
			for (let i = 0; i < count; i++) {
				vals[i] = readF32BE();
			}
		} else {
			for (let i = 0; i < count; i++) {
				vals[i] = readI16LE();
			}
		}
		return { key, type, value: vals };
	};

	let version = 1;
	let name = '';
	const meta: PBJMetaEntry[] = [];
	const params: PBJParam[] = [];
	let outCoordParam: PBJParam | null = null;
	let outParam: PBJParam | null = null;
	let lastParam: PBJParam | null = null;
	const textures: PBJTexture[] = [];

	let maxFloatReg = 1;
	let maxIntReg = 1;

	const trackReg = (rawReg: number, extraRegs: number): void => {
		const idx = (rawReg & 0x7FFF) + extraRegs;
		if (rawReg & 0x8000) {
			if (idx > maxIntReg) maxIntReg = idx;
		} else {
			if (idx > maxFloatReg) maxFloatReg = idx;
		}
	};

	// Temporary dynamic arrays for instructions before packing to typed arrays.
	const ops: number[] = [];
	const dstRegs: number[] = [];
	const dstMasks: number[] = [];
	const matSizes: number[] = [];
	const srcLens: number[] = [];
	const srcRegs: number[] = [];
	const srcSwizs: number[] = [];
	const texIdxs: number[] = [];
	const constFs: number[] = [];
	const constIs: number[] = [];
	const selS1Regs: number[] = [];
	const selS1Swizs: number[] = [];
	const selS2Regs: number[] = [];
	const selS2Swizs: number[] = [];
	let hasSel = false;

	const MAT_SIZES = [0, 2, 3, 4];

	while (pos < len) {
		const code = readU8();

		if (code === 0xA5) {
			version = readI32LE();
			if (version !== 1) {
				throw new PBJParseError('Unsupported PBJ version: ' + version);
			}
			continue;
		}
		if (code === 0xA4) {
			const nLen = readU16LE();
			need(nLen);
			let s = '';
			for (let i = 0; i < nLen; i++) {
				s += String.fromCharCode(bytes[pos++]);
			}
			name = s;
			continue;
		}
		if (code === 0xA0) {
			meta.push(readMeta());
			continue;
		}
		if (code === 0xA1) {
			const qualifier = readU8();
			const type = readU8();
			const rawReg = readU16LE();
			const mask = readU8();
			const pName = readCString();
			if (qualifier !== 1 && qualifier !== 2) {
				throw new PBJParseError('Invalid parameter qualifier: ' + qualifier);
			}
			if (pbjTypeComponentCount(type) === 0) {
				throw new PBJParseError('Invalid parameter type: ' + type);
			}
			const extra = type === PBJType.FLOAT4X4 ? 3 : (type === PBJType.FLOAT3X3 ? 2 : 0);
			trackReg(rawReg, extra);
			const p: PBJParam = {
				name: pName,
				qualifier,
				type,
				regIndex: rawReg & 0x7FFF,
				isIntReg: (rawReg & 0x8000) !== 0,
				mask,
				meta: [],
				index: -1,
			};
			if (qualifier === 2) {
				outParam = p;
			} else if (pName === '_OutCoord') {
				outCoordParam = p;
			} else {
				p.index = params.length;
				params.push(p);
			}
			lastParam = p;
			continue;
		}
		if (code === 0xA2) {
			const m = readMeta();
			if (lastParam) {
				lastParam.meta.push(m);
			}
			continue;
		}
		if (code === 0xA3) {
			const tIdx = readU8();
			const channels = readU8();
			const tName = readCString();
			textures.push({ name: tName, index: tIdx, channels });
			continue;
		}

		if (code > PBJOpcode.ALL) {
			throw new PBJParseError('Unknown PBJ opcode: 0x' + code.toString(16));
		}

		// Regular instruction (8 bytes total, or 16 for SEL).
		need(7);
		const dReg = readU16LE();
		const b3 = readU8();
		const dMask = (b3 >>> 4) & 0x0F;
		const mCode = (b3 >>> 2) & 0x03;
		const mSize = MAT_SIZES[mCode];
		const sLen = (b3 & 0x03) + 1;

		let sReg = 0;
		let sSwiz = 0;
		let tIdx = 0;
		let cF = 0;
		let cI = 0;
		let s1Reg = 0;
		let s1Swiz = 0;
		let s2Reg = 0;
		let s2Swiz = 0;

		if (code === PBJOpcode.SET) {
			if (dReg & 0x8000) {
				cI = readI32LE();
			} else {
				cF = readF32BE();
			}
			trackReg(dReg, 0);
		} else if (code === PBJOpcode.SEL) {
			hasSel = true;
			sReg = readU16LE();
			sSwiz = readU8();
			readU8(); // pad
			need(8);
			s1Reg = readU16LE();
			s1Swiz = readU8();
			readU8(); // src1 size/pad
			s2Reg = readU16LE();
			s2Swiz = readU8();
			readU8(); // src2 size/pad
			trackReg(dReg, 0);
			trackReg(sReg, 0);
			trackReg(s1Reg, 0);
			trackReg(s2Reg, 0);
		} else if (code === PBJOpcode.IF) {
			sReg = readU16LE();
			sSwiz = readU8();
			readU8();
			trackReg(sReg, 0);
		} else if (code === PBJOpcode.ELSE || code === PBJOpcode.END || code === PBJOpcode.NOP) {
			pos += 4;
		} else {
			sReg = readU16LE();
			sSwiz = readU8();
			tIdx = readU8();
			const extraDst = mSize === 4 ? 3 : (mSize === 3 ? 2 : 0);
			const extraSrc = (code === PBJOpcode.MMMUL || code === PBJOpcode.VMMUL || code === PBJOpcode.MVMUL || (code === PBJOpcode.MOV && mSize > 0))
				? extraDst : 0;
			trackReg(dReg, extraDst);
			trackReg(sReg, extraSrc);
		}

		ops.push(code);
		dstRegs.push(dReg);
		dstMasks.push(dMask);
		matSizes.push(mSize);
		srcLens.push(sLen);
		srcRegs.push(sReg);
		srcSwizs.push(sSwiz);
		texIdxs.push(tIdx);
		constFs.push(cF);
		constIs.push(cI);
		selS1Regs.push(s1Reg);
		selS1Swizs.push(s1Swiz);
		selS2Regs.push(s2Reg);
		selS2Swizs.push(s2Swiz);
	}

	if (!outParam) {
		throw new PBJParseError('PBJ kernel has no output parameter');
	}

	const opCount = ops.length;
	const opArr = new Uint8Array(ops);
	const constIArr = new Int32Array(constIs);

	// Pre-resolve if/else/end jump targets into constIArr.
	const ifStack: number[] = [];
	const elseStack: number[] = [];
	for (let i = 0; i < opCount; i++) {
		const c = opArr[i];
		if (c === PBJOpcode.IF) {
			ifStack.push(i);
			elseStack.push(-1);
		} else if (c === PBJOpcode.ELSE) {
			if (ifStack.length === 0 || elseStack[elseStack.length - 1] !== -1) {
				throw new PBJParseError('Unmatched else in PBJ');
			}
			const ifIdx = ifStack[ifStack.length - 1];
			constIArr[ifIdx] = i + 1;
			elseStack[elseStack.length - 1] = i;
		} else if (c === PBJOpcode.END) {
			if (ifStack.length === 0) {
				throw new PBJParseError('Unmatched end in PBJ');
			}
			const ifIdx = ifStack.pop()!;
			const elseIdx = elseStack.pop()!;
			if (elseIdx !== -1) {
				constIArr[elseIdx] = i + 1;
			} else {
				constIArr[ifIdx] = i + 1;
			}
		}
	}
	if (ifStack.length !== 0) {
		throw new PBJParseError('Unclosed if in PBJ');
	}

	return {
		version,
		name,
		meta,
		params,
		outCoordParam,
		outParam,
		textures,
		maxFloatReg,
		maxIntReg,
		opCount,
		op: opArr,
		dstReg: new Uint16Array(dstRegs),
		dstMask: new Uint8Array(dstMasks),
		matSize: new Uint8Array(matSizes),
		srcLen: new Uint8Array(srcLens),
		srcReg: new Uint16Array(srcRegs),
		srcSwizzle: new Uint8Array(srcSwizs),
		texIdx: new Uint8Array(texIdxs),
		constF: new Float32Array(constFs),
		constI: constIArr,
		selSrc1Reg: hasSel ? new Uint16Array(selS1Regs) : null,
		selSrc1Swiz: hasSel ? new Uint8Array(selS1Swizs) : null,
		selSrc2Reg: hasSel ? new Uint16Array(selS2Regs) : null,
		selSrc2Swiz: hasSel ? new Uint8Array(selS2Swizs) : null,
	};
}
