import { ASObject, ByteArray } from '@awayfl/avm2';
import { ShaderData } from './ShaderData';
import { ShaderPrecision } from './ShaderPrecision';

export class Shader extends ASObject {
	public static classInitializer: any = null;
	public static classSymbols: string[] = null;
	public static instanceSymbols: string[] = null;

	private _data: ShaderData = null;
	private _precisionHint: string = ShaderPrecision.FULL;

	constructor(byteCode: ByteArray = null) {
		super();
	}

	public get data(): ShaderData {
		return this._data;
	}

	public set data(value: ShaderData) {
		this._data = value;
	}

	public get precisionHint(): string {
		return this._precisionHint || ShaderPrecision.FULL;
	}

	public set precisionHint(value: string) {
		this._precisionHint = value;
	}
}
