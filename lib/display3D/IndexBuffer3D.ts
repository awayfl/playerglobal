import { ASObject, ByteArray, Uint32Vector } from '@awayfl/avm2';

export class IndexBuffer3D extends ASObject {
	static classInitializer: any = null;
	static axClass: typeof IndexBuffer3D;

	public _gl: WebGLRenderingContext;
	public _buffer: WebGLBuffer;
	public _numIndices: number = 0;
	public _usage: number = 0;

	constructor() {
		super();
	}

	public _init(gl: WebGLRenderingContext, numIndices: number, usage: number): void {
		this._gl = gl;
		this._numIndices = numIndices | 0;
		this._usage = usage;
		this._buffer = gl.createBuffer();
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._buffer);
		gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this._numIndices * 2, usage);
	}

	public uploadFromVector(
		data: Uint32Vector,
		startOffset: number,
		count: number
	): void {
		if (!this._buffer || !data || count <= 0) return;
		const n = count | 0;
		const u16 = new Uint16Array(n);
		const view = (data as any)._view ? (data as any)._view() : null;
		if (view) {
			for (let i = 0; i < n; i++) {
				u16[i] = view[i];
			}
		} else {
			for (let i = 0; i < n; i++) {
				u16[i] = data.axGetPublicProperty(i) & 0xffff;
			}
		}
		const gl = this._gl;
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._buffer);
		gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, (startOffset | 0) * 2, u16);
	}

	public uploadFromByteArray(
		data: ByteArray,
		byteArrayOffset: number,
		startOffset: number,
		count: number
	): void {
		if (!this._buffer || !data || count <= 0) return;
		const off = byteArrayOffset | 0;
		const byteLen = (count | 0) * 2;
		const slice = data.getBytes().subarray(off, off + byteLen);
		const gl = this._gl;
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._buffer);
		gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, (startOffset | 0) * 2, slice);
	}

	public dispose(): void {
		if (this._gl && this._buffer) {
			this._gl.deleteBuffer(this._buffer);
			this._buffer = null;
		}
	}
}
