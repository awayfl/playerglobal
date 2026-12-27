import { ASArray, ASObject } from '@awayfl/avm2';

export class ShaderParameter extends ASObject {
	public static classInitializer: any = null;
	public static classSymbols: string[] = null;
	public static instanceSymbols: string[] = null;

	private _value: ASArray = null;
	private _type: string = 'float';
	private _index: number = 0;

	constructor() {
		super();
	}

	public _init(type: string, index: number, defaultValue: ASArray | null): void {
		this._type = type;
		this._index = index | 0;
		if (defaultValue) {
			this._value = this.sec.createArrayUnsafe(defaultValue.value.slice());
		}
	}

	public get value(): ASArray {
		return this._value;
	}

	public set value(v: ASArray) {
		this._value = v;
	}

	public get type(): string {
		return this._type;
	}

	public get index(): number {
		return this._index;
	}
}
