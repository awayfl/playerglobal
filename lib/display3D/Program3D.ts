import { ASObject, ByteArray } from '@awayfl/avm2';
import { ByteArray as CoreByteArray } from '@awayjs/core';
import { AGALTokenizer, AGLSLParser, Destination } from '@awayjs/stage';

const tokenizer = new AGALTokenizer();
const aglslParser = new AGLSLParser();

function toCoreByteArray(ba: ByteArray): CoreByteArray {
	const src = ba.getBytes();
	const len = ba.length | 0;
	const core = new CoreByteArray();
	core.setArrayBuffer(src.buffer.slice(src.byteOffset, src.byteOffset + len));
	core.position = 0;
	return core;
}

export class Program3D extends ASObject {
	static classInitializer: any = null;
	static axClass: typeof Program3D;

	public _gl: WebGLRenderingContext;
	public _program: WebGLProgram = null;
	public _vcLoc: WebGLUniformLocation = null;
	public _fcLoc: WebGLUniformLocation = null;
	public _vcCount: number = 0;
	public _fcCount: number = 0;
	public _rttFlipYLoc: WebGLUniformLocation = null;
	public _attrLocs: number[] = [-1, -1, -1, -1, -1, -1, -1, -1];
	public _samplerLocs: WebGLUniformLocation[] = [];
	public _samplers: Destination[] = [];

	constructor() {
		super();
	}

	public _init(gl: WebGLRenderingContext): void {
		this._gl = gl;
		this._program = null;
		this._vcLoc = null;
		this._fcLoc = null;
		this._vcCount = 0;
		this._fcCount = 0;
		this._rttFlipYLoc = null;
		this._attrLocs = [-1, -1, -1, -1, -1, -1, -1, -1];
		this._samplerLocs = [];
		this._samplers = [];
	}

	public upload(vertexProgram: ByteArray, fragmentProgram: ByteArray): void {
		if (!this._gl || !vertexProgram || !fragmentProgram) return;
		const gl = this._gl;

		if (this._program) {
			gl.deleteProgram(this._program);
			this._program = null;
		}

		const vDesc = tokenizer.decribeAGALByteArray(toCoreByteArray(vertexProgram));
		const fDesc = tokenizer.decribeAGALByteArray(toCoreByteArray(fragmentProgram));

		const vHigh = gl.getShaderPrecisionFormat(gl.VERTEX_SHADER, gl.HIGH_FLOAT);
		const fHigh = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
		const vPrec = vHigh && vHigh.precision ? 'highp' : 'mediump';
		const fPrec = fHigh && fHigh.precision ? 'highp' : 'mediump';

		let vSrc = aglslParser.parse(vDesc, vPrec, false);
		const fSrc = aglslParser.parse(fDesc, fPrec, false);

		// Fix indirect vertex constant indexing (AGLSLParser emits vcarrr[...])
		if (vDesc.hasindirect) {
			vSrc = vSrc.replace(/vcarrr\[/g, 'vc[');
			if (/uniform vec4 vc\[\d+\];/.test(vSrc)) {
				vSrc = vSrc.replace(/uniform vec4 vc\[\d+\];/, 'uniform vec4 vc[128];');
			} else {
				vSrc = vSrc.replace('vec4 outpos;', 'uniform vec4 vc[128];\nvec4 outpos;');
			}
			this._vcCount = 128;
		} else {
			this._vcCount = vDesc.regread[1].length;
		}
		this._fcCount = fDesc.regread[1].length;

		// Inject RTT Y-flip uniform for Stage3D FBO orientation
		vSrc = vSrc.replace('vec4 outpos;', 'uniform float _rttFlipY;\nvec4 outpos;');
		vSrc = vSrc.replace(
			'gl_Position = vec4(outpos.x, outpos.y, outpos.z*2.0 - outpos.w, outpos.w);',
			'gl_Position = vec4(outpos.x, outpos.y * _rttFlipY, outpos.z*2.0 - outpos.w, outpos.w);'
		);

		const vs = gl.createShader(gl.VERTEX_SHADER);
		gl.shaderSource(vs, vSrc);
		gl.compileShader(vs);
		if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
			const log = gl.getShaderInfoLog(vs);
			gl.deleteShader(vs);
			console.error('[Program3D] Vertex shader compile error:', log, '\n' + vSrc);
			throw new Error('Program3D vertex shader compile error: ' + log);
		}

		const fs = gl.createShader(gl.FRAGMENT_SHADER);
		gl.shaderSource(fs, fSrc);
		gl.compileShader(fs);
		if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
			const log = gl.getShaderInfoLog(fs);
			gl.deleteShader(vs);
			gl.deleteShader(fs);
			console.error('[Program3D] Fragment shader compile error:', log, '\n' + fSrc);
			throw new Error('Program3D fragment shader compile error: ' + log);
		}

		const prog = gl.createProgram();
		gl.attachShader(prog, vs);
		gl.attachShader(prog, fs);
		for (let i = 0; i < 8; i++) {
			gl.bindAttribLocation(prog, i, 'va' + i);
		}
		gl.linkProgram(prog);
		gl.deleteShader(vs);
		gl.deleteShader(fs);

		if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
			const log = gl.getProgramInfoLog(prog);
			gl.deleteProgram(prog);
			console.error('[Program3D] Link error:', log, '\nVS:\n' + vSrc + '\nFS:\n' + fSrc);
			throw new Error('Program3D link error: ' + log);
		}

		this._program = prog;
		this._vcLoc = gl.getUniformLocation(prog, 'vc');
		this._fcLoc = gl.getUniformLocation(prog, 'fc');
		this._rttFlipYLoc = gl.getUniformLocation(prog, '_rttFlipY');

		for (let i = 0; i < 8; i++) {
			this._attrLocs[i] = gl.getAttribLocation(prog, 'va' + i);
		}

		this._samplers = fDesc.samplers || [];
		this._samplerLocs = [];
		for (let i = 0; i < 8; i++) {
			this._samplerLocs[i] = this._samplers[i] ? gl.getUniformLocation(prog, 'fs' + i) : null;
		}
	}

	public dispose(): void {
		if (this._gl && this._program) {
			this._gl.deleteProgram(this._program);
			this._program = null;
		}
	}
}
