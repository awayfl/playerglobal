import { ASObject, ByteArray, Float64Vector } from '@awayfl/avm2';

export class VertexBuffer3D extends ASObject {
	static classInitializer: any = null;
	static axClass: typeof VertexBuffer3D;

	public _gl: WebGLRenderingContext;
	public _buffer: WebGLBuffer;
	public _numVertices: number = 0;
	public _data32PerVertex: number = 0;
	public _usage: number = 0;

	constructor() {
		super();
	}

	public _init(
		gl: WebGLRenderingContext,
		numVertices: number,
		data32PerVertex: number,
		usage: number
	): void {
		this._gl = gl;
		this._numVertices = numVertices | 0;
		this._data32PerVertex = data32PerVertex | 0;
		this._usage = usage;
		this._buffer = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, this._buffer);
		gl.bufferData(gl.ARRAY_BUFFER, this._numVertices * this._data32PerVertex * 4, usage);
	}

	public uploadFromVector(
		data: Float64Vector,
		startVertex: number,
		numVertices: number
	): void {
		if (!this._buffer || !data || numVertices <= 0) return;
		const count = (numVertices | 0) * this._data32PerVertex;
		const view = (data as any)._view ? (data as any)._view() : null;
		const f32 = new Float32Array(count);
		if (view) {
			for (let i = 0; i < count; i++) {
				f32[i] = view[i];
			}
		} else {
			for (let i = 0; i < count; i++) {
				f32[i] = +data.axGetPublicProperty(i);
			}
		}
		const gl = this._gl;
		gl.bindBuffer(gl.ARRAY_BUFFER, this._buffer);
		gl.bufferSubData(gl.ARRAY_BUFFER, (startVertex | 0) * this._data32PerVertex * 4, f32);
	}

	public uploadFromByteArray(
		data: ByteArray,
		byteArrayOffset: number,
		startVertex: number,
		numVertices: number
	): void {
		if (!this._buffer || !data || numVertices <= 0) return;
		const byteLen = (numVertices | 0) * this._data32PerVertex * 4;
		const off = byteArrayOffset | 0;
		const raw = data.getBytes();
		const slice = raw.subarray(off, off + byteLen);
		const gl = this._gl;
		gl.bindBuffer(gl.ARRAY_BUFFER, this._buffer);
		gl.bufferSubData(gl.ARRAY_BUFFER, (startVertex | 0) * this._data32PerVertex * 4, slice);
	}

	public dispose(): void {
		if (this._gl && this._buffer) {
			this._gl.deleteBuffer(this._buffer);
			this._buffer = null;
		}
	}
}
