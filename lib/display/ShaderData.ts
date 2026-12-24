import { ASObject, ByteArray, Errors } from '@awayfl/avm2';
import { SecurityDomain } from '../SecurityDomain';
import { parsePBJ, PBJParseError, PBJProgram, pbjTypeName } from './pixelbender/PBJParser';
import { ShaderInput } from './ShaderInput';
import { ShaderParameter } from './ShaderParameter';

export class ShaderData extends ASObject {
	public static classInitializer: any = null;
	public static classSymbols: string[] = null;
	public static instanceSymbols: string[] = null;

	public _program: PBJProgram | null = null;

	constructor(byteCode: ByteArray) {
		super();
		if (byteCode) {
			this._setByteCode(byteCode);
		}
	}

	// Native method called by the AS3 ShaderData constructor.
	public _setByteCode(byteCode: ByteArray): void {
		if (!byteCode || byteCode.length === 0) {
			this.sec.throwError('Error', Errors.EOFError);
		}
		const raw: any = (byteCode as any)._buffer;
		const slice = raw instanceof Uint8Array ? raw.subarray(0, byteCode.length) : new Uint8Array(raw, 0, byteCode.length);

		let program: PBJProgram;
		try {
			program = parsePBJ(slice);
		} catch (e) {
			this.sec.throwError('Error', Errors.EOFError);
		}

		this._program = program;
		const sec = this.sec as SecurityDomain;

		// Expose kernel name and kernel metadata.
		this.axSetPublicProperty('name', program.name);
		for (let i = 0; i < program.meta.length; i++) {
			const m = program.meta[i];
			if (typeof m.value === 'string') {
				this.axSetPublicProperty(m.key, m.value);
			} else if (m.value.length === 1) {
				this.axSetPublicProperty(m.key, m.value[0]);
			} else {
				this.axSetPublicProperty(m.key, sec.createArrayUnsafe(m.value.slice()));
			}
		}

		// Expose texture inputs as ShaderInput instances.
		const inputClass = sec.flash.display.ShaderInput.axClass;
		for (let i = 0; i < program.textures.length; i++) {
			const tex = program.textures[i];
			const si: ShaderInput = inputClass.axConstruct([]);
			si._init(tex.channels, tex.index);
			si.axSetPublicProperty('name', tex.name);
			this.axSetPublicProperty(tex.name, si);
		}

		// Expose input parameters as ShaderParameter instances (_OutCoord and output hidden).
		const paramClass = sec.flash.display.ShaderParameter.axClass;
		for (let i = 0; i < program.params.length; i++) {
			const p = program.params[i];
			const sp: ShaderParameter = paramClass.axConstruct([]);
			let defaultArr = null;
			for (let j = 0; j < p.meta.length; j++) {
				const m = p.meta[j];
				if (typeof m.value === 'string') {
					sp.axSetPublicProperty(m.key, m.value);
				} else {
					const arr = sec.createArrayUnsafe(m.value.slice());
					sp.axSetPublicProperty(m.key, arr);
					if (m.key === 'defaultValue') {
						defaultArr = arr;
					}
				}
			}
			sp._init(pbjTypeName(p.type), p.index, defaultArr);
			sp.axSetPublicProperty('name', p.name);
			this.axSetPublicProperty(p.name, sp);
		}
	}
}
