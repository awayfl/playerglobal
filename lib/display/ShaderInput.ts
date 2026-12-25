import { ASObject } from '@awayfl/avm2';

export class ShaderInput extends ASObject {
	public static classInitializer: any = null;
	public static classSymbols: string[] = null;
	public static instanceSymbols: string[] = null;

	private _input: ASObject = null;
	private _width: number = 0;
	private _height: number = 0;
	private _channels: number = 0;
	private _index: number = 0;

	constructor() {
		super();
	}

	public _init(channels: number, index: number): void {
		this._channels = channels | 0;
		this._index = index | 0;
	}

	public get input(): ASObject {
		return this._input;
	}

	public set input(value: ASObject) {
		this._input = value;
	}

	public get width(): number {
		return this._width;
	}

	public set width(value: number) {
		this._width = value | 0;
	}

	public get height(): number {
		return this._height;
	}

	public set height(value: number) {
		this._height = value | 0;
	}

	public get channels(): number {
		return this._channels;
	}

	public get index(): number {
		return this._index;
	}
}
