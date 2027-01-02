// Dedicated offscreen WebGL runner for Pixel Bender (ShaderJob, ShaderFilter, GraphicsShaderFill).
import { Settings } from '../../Settings';
import { PBJEvalOptions, PBJSampler } from './PBJEvaluator';
import { packFromRGBA } from './PBJConvert';
import { PBJProgram, PBJType, pbjTypeComponentCount } from './PBJParser';
import { buildParamUniforms, PBJGLSLResult, transpilePBJToGLSL } from './PBJToGLSL';

const VERT_100 = [
	'attribute vec2 aPos;',
	'void main() { gl_Position = vec4(aPos, 0.0, 1.0); }'
].join('\n') + '\n';

const VERT_300 = [
	'#version 300 es',
	'in vec2 aPos;',
	'void main() { gl_Position = vec4(aPos, 0.0, 1.0); }'
].join('\n') + '\n';

const PROBE_FRAG_100 = [
	'precision highp float;',
	'void main() { gl_FragColor = vec4(1.5, -2.25, 0.0, 42.5); }'
].join('\n') + '\n';

const PROBE_FRAG_300 = [
	'#version 300 es',
	'precision highp float;',
	'out vec4 _o;',
	'void main() { _o = vec4(1.5, -2.25, 0.0, 42.5); }'
].join('\n') + '\n';

interface CachedGLProgram {
	program: PBJProgram;
	clampOOB: boolean;
	gen: number;
	glProgram: WebGLProgram | null;
	glsl: PBJGLSLResult | null;
	uCoordOffset: WebGLUniformLocation | null;
	uCoordXform0: WebGLUniformLocation | null;
	uCoordXform1: WebGLUniformLocation | null;
	uQuantize8: WebGLUniformLocation | null;
	uParams: (WebGLUniformLocation | null)[];
	uTex: (WebGLUniformLocation | null)[];
	uTexRect: (WebGLUniformLocation | null)[];
	uTexInvSize: (WebGLUniformLocation | null)[];
}

function createTex(gl: WebGLRenderingContext): WebGLTexture {
	const tex = gl.createTexture();
	gl.bindTexture(gl.TEXTURE_2D, tex);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	return tex;
}

class PBJWebGLRunner {
	private _initialized: boolean = false;
	private _available: boolean = false;
	private _isWebGL2: boolean = false;
	private _canFloatTex: boolean = false;
	private _canFloatRT: boolean = false;
	private _maxTexSize: number = 0;
	private _maxTexUnits: number = 0;
	private _gen: number = 0;

	private _canvas: HTMLCanvasElement | null = null;
	private _gl: WebGLRenderingContext | null = null;
	private _quadVBO: WebGLBuffer | null = null;
	private _fbo: WebGLFramebuffer | null = null;

	private _rtRGBA8: WebGLTexture | null = null;
	private _rtRGBA8W: number = 0;
	private _rtRGBA8H: number = 0;

	private _rtFloat: WebGLTexture | null = null;
	private _rtFloatW: number = 0;
	private _rtFloatH: number = 0;

	private _inputTextures: (WebGLTexture | null)[] = [];
	private _inputW: number[] = [];
	private _inputH: number[] = [];
	private _attached: WebGLTexture | null = null;
	private _readF32: Float32Array = null;
	private _readU8: Uint8Array = null;
	private _programCache: CachedGLProgram[] = [];
	private static readonly MAX_CACHED_PROGRAMS = 64;

	private _init(): boolean {
		if (this._initialized) {
			return this._available && this._gl !== null && !this._gl.isContextLost();
		}
		this._initialized = true;

		if (typeof document === 'undefined') {
			return false;
		}
		const canvas = document.createElement('canvas');
		canvas.width = 2;
		canvas.height = 2;
		const attrs: WebGLContextAttributes = {
			alpha: true,
			antialias: false,
			depth: false,
			stencil: false,
			premultipliedAlpha: true,
			preserveDrawingBuffer: false,
		};

		let gl: WebGLRenderingContext | null = null;
		let isWebGL2 = false;
		try {
			gl = <WebGLRenderingContext> canvas.getContext('webgl2', attrs);
			if (gl) {
				isWebGL2 = true;
			} else {
				gl = <WebGLRenderingContext> (canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs));
			}
		} catch (e) {
			gl = null;
		}

		if (!gl) {
			return false;
		}

		canvas.addEventListener('webglcontextlost', (e) => {
			e.preventDefault();
			this._resetGL();
		}, false);

		this._canvas = canvas;
		this._gl = gl;
		this._isWebGL2 = isWebGL2;
		this._gen++;
		this._maxTexSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;
		this._maxTexUnits = gl.getParameter(gl.MAX_TEXTURE_IMAGE_UNITS) || 8;

		// Fullscreen quad VBO.
		const vbo = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
			-1, -1, 1, -1, -1, 1,
			-1, 1, 1, -1, 1, 1,
		]), gl.STATIC_DRAW);
		this._quadVBO = vbo;
		this._fbo = gl.createFramebuffer();

		// Probe float texture and float FBO + readPixels support once lazily.
		this._canFloatTex = isWebGL2 || !!gl.getExtension('OES_texture_float');
		this._canFloatRT = this._probeFloatRenderTarget(gl, isWebGL2);

		// Fixed state for this private context.
		gl.disable(gl.BLEND);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
		gl.bindBuffer(gl.ARRAY_BUFFER, this._quadVBO);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		gl.bindFramebuffer(gl.FRAMEBUFFER, this._fbo);

		this._available = true;
		return true;
	}

	private _resetGL(): void {
		this._initialized = false;
		this._available = false;
		this._gl = null;
		this._quadVBO = null;
		this._fbo = null;
		this._rtRGBA8 = null;
		this._rtRGBA8W = 0;
		this._rtRGBA8H = 0;
		this._rtFloat = null;
		this._rtFloatW = 0;
		this._rtFloatH = 0;
		this._inputTextures.length = 0;
		this._inputW.length = 0;
		this._inputH.length = 0;
		this._attached = null;
		this._programCache.length = 0;
	}

	private _probeFloatRenderTarget(gl: WebGLRenderingContext, isWebGL2: boolean): boolean {
		if (!this._canFloatTex) return false;
		if (isWebGL2) {
			if (!gl.getExtension('EXT_color_buffer_float')) return false;
		} else {
			if (!gl.getExtension('WEBGL_color_buffer_float')) return false;
		}

		let tex: WebGLTexture | null = null;
		let prog: WebGLProgram | null = null;
		try {
			tex = gl.createTexture();
			gl.bindTexture(gl.TEXTURE_2D, tex);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
			gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
			const internalFmt = isWebGL2 ? (<WebGL2RenderingContext> gl).RGBA32F : gl.RGBA;
			gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, 2, 2, 0, gl.RGBA, gl.FLOAT, null);

			gl.bindFramebuffer(gl.FRAMEBUFFER, this._fbo);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
			if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
				return false;
			}

			prog = this._compileProgram(gl, isWebGL2 ? VERT_300 : VERT_100, isWebGL2 ? PROBE_FRAG_300 : PROBE_FRAG_100);
			if (!prog) return false;

			gl.viewport(0, 0, 2, 2);
			gl.disable(gl.BLEND);
			gl.useProgram(prog);
			gl.bindBuffer(gl.ARRAY_BUFFER, this._quadVBO);
			gl.enableVertexAttribArray(0);
			gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
			gl.drawArrays(gl.TRIANGLES, 0, 6);

			const out = new Float32Array(4);
			gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, out);
			if (gl.getError() !== gl.NO_ERROR) return false;

			return Math.abs(out[0] - 1.5) < 1e-4 &&
				Math.abs(out[1] + 2.25) < 1e-4 &&
				Math.abs(out[2]) < 1e-4 &&
				Math.abs(out[3] - 42.5) < 1e-4;
		} catch (e) {
			return false;
		} finally {
			gl.bindFramebuffer(gl.FRAMEBUFFER, null);
			if (tex) gl.deleteTexture(tex);
			if (prog) gl.deleteProgram(prog);
		}
	}

	private _compileProgram(gl: WebGLRenderingContext, vertSrc: string, fragSrc: string): WebGLProgram | null {
		const vs = gl.createShader(gl.VERTEX_SHADER);
		const fs = gl.createShader(gl.FRAGMENT_SHADER);
		if (!vs || !fs) return null;

		gl.shaderSource(vs, vertSrc);
		gl.compileShader(vs);
		if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
			gl.deleteShader(vs);
			gl.deleteShader(fs);
			return null;
		}

		gl.shaderSource(fs, fragSrc);
		gl.compileShader(fs);
		if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
			gl.deleteShader(vs);
			gl.deleteShader(fs);
			return null;
		}

		const prog = gl.createProgram();
		if (!prog) {
			gl.deleteShader(vs);
			gl.deleteShader(fs);
			return null;
		}
		gl.attachShader(prog, vs);
		gl.attachShader(prog, fs);
		gl.bindAttribLocation(prog, 0, 'aPos');
		gl.linkProgram(prog);
		gl.deleteShader(vs);
		gl.deleteShader(fs);

		if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
			gl.deleteProgram(prog);
			return null;
		}
		return prog;
	}

	private _getProgram(program: PBJProgram, clampOOB: boolean): CachedGLProgram | null {
		const gl = this._gl!;
		const cache = this._programCache;
		for (let i = 0; i < cache.length; i++) {
			const e = cache[i];
			if (e.program === program && e.clampOOB === clampOOB && e.gen === this._gen) {
				return e.glProgram ? e : null;
			}
		}

		const glsl = transpilePBJToGLSL(program, { clampOOB, glsl300: this._isWebGL2 });
		const glProgram = glsl
			? this._compileProgram(gl, glsl.glsl300 ? VERT_300 : VERT_100, glsl.fragment)
			: null;

		const uParams: (WebGLUniformLocation | null)[] = new Array(program.params.length);
		const uTex: (WebGLUniformLocation | null)[] = [];
		const uTexRect: (WebGLUniformLocation | null)[] = [];
		const uTexInvSize: (WebGLUniformLocation | null)[] = [];

		if (glProgram && glsl) {
			gl.useProgram(glProgram);
			for (let i = 0; i < program.params.length; i++) {
				uParams[i] = gl.getUniformLocation(glProgram, 'uP' + program.params[i].index);
			}
			for (let i = 0; i < glsl.textures.length; i++) {
				const idx = glsl.textures[i];
				uTex[i] = gl.getUniformLocation(glProgram, 'uTex' + idx);
				if (uTex[i]) gl.uniform1i(uTex[i], i);
				uTexRect[i] = gl.getUniformLocation(glProgram, 'uTexRect' + idx);
				uTexInvSize[i] = gl.getUniformLocation(glProgram, 'uTexInvSize' + idx);
			}
		}

		const entry: CachedGLProgram = {
			program,
			clampOOB,
			gen: this._gen,
			glProgram,
			glsl,
			uCoordOffset: glProgram ? gl.getUniformLocation(glProgram, 'uCoordOffset') : null,
			uCoordXform0: glProgram ? gl.getUniformLocation(glProgram, 'uCoordXform0') : null,
			uCoordXform1: glProgram ? gl.getUniformLocation(glProgram, 'uCoordXform1') : null,
			uQuantize8: glProgram ? gl.getUniformLocation(glProgram, 'uQuantize8') : null,
			uParams,
			uTex,
			uTexRect,
			uTexInvSize,
		};

		if (cache.length >= PBJWebGLRunner.MAX_CACHED_PROGRAMS) {
			const evicted = cache.shift();
			if (evicted && evicted.glProgram) {
				gl.deleteProgram(evicted.glProgram);
			}
		}
		cache.push(entry);
		return glProgram ? entry : null;
	}

	private _ensureRenderTarget(width: number, height: number, isFloat: boolean): WebGLTexture | null {
		const gl = this._gl!;
		if (isFloat) {
			if (!this._rtFloat) {
				this._rtFloat = gl.createTexture();
			}
			if (this._rtFloatW !== width || this._rtFloatH !== height) {
				gl.bindTexture(gl.TEXTURE_2D, this._rtFloat);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
				const internalFmt = this._isWebGL2 ? (<WebGL2RenderingContext> gl).RGBA32F : gl.RGBA;
				gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, width, height, 0, gl.RGBA, gl.FLOAT, null);
				this._rtFloatW = width;
				this._rtFloatH = height;
			}
			return this._rtFloat;
		} else {
			if (!this._rtRGBA8) {
				this._rtRGBA8 = gl.createTexture();
			}
			if (this._rtRGBA8W !== width || this._rtRGBA8H !== height) {
				gl.bindTexture(gl.TEXTURE_2D, this._rtRGBA8);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
				gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
				this._rtRGBA8W = width;
				this._rtRGBA8H = height;
			}
			return this._rtRGBA8;
		}
	}

	private _draw(program: PBJProgram, opts: PBJEvalOptions, isFloatTarget: boolean): boolean {
		const width = opts.width | 0;
		const height = opts.height | 0;
		if (width <= 0 || height <= 0) return false;
		if (!this._init()) return false;
		if (isFloatTarget && !this._canFloatRT) return false;
		if (width > this._maxTexSize || height > this._maxTexSize) return false;

		const entry = this._getProgram(program, opts.clampOOB);
		if (!entry || !entry.glProgram || !entry.glsl) return false;

		const texIndices = entry.glsl.textures;
		if (texIndices.length > this._maxTexUnits) return false;

		// Check input textures fit and can be uploaded without precision loss.
		for (let i = 0; i < texIndices.length; i++) {
			const s = opts.samplers[texIndices[i]];
			if (!s) continue;
			if (s.width > this._maxTexSize || s.height > this._maxTexSize) return false;
			if (s.isFloat && !this._canFloatTex) return false;
		}

		const gl = this._gl!;
		const rt = this._ensureRenderTarget(width, height, isFloatTarget);
		if (!rt) return false;
		if (this._attached !== rt) {
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rt, 0);
			this._attached = rt;
		}
		gl.viewport(0, 0, width, height);
		gl.useProgram(entry.glProgram);

		// Coordinate uniforms.
		if (entry.uCoordOffset) {
			gl.uniform2f(entry.uCoordOffset, opts.offsetX || 0, opts.offsetY || 0);
		}
		const ct = opts.coordTransform;
		if (entry.uCoordXform0) {
			if (ct) {
				gl.uniform4f(entry.uCoordXform0, ct[0], ct[1], ct[2], ct[3]);
			} else {
				gl.uniform4f(entry.uCoordXform0, 1, 0, 0, 1);
			}
		}
		if (entry.uCoordXform1) {
			if (ct) {
				gl.uniform2f(entry.uCoordXform1, ct[4], ct[5]);
			} else {
				gl.uniform2f(entry.uCoordXform1, 0, 0);
			}
		}

		if (entry.uQuantize8) {
			gl.uniform1f(entry.uQuantize8, isFloatTarget ? 0.0 : 1.0);
		}

		// Parameter uniforms.
		const uniforms = buildParamUniforms(program, opts.params);
		for (let i = 0; i < uniforms.length; i++) {
			const loc = entry.uParams[i];
			if (!loc) continue;
			const u = uniforms[i];
			const v = u.values;
			switch (u.type) {
				case PBJType.FLOAT: gl.uniform1f(loc, v[0]); break;
				case PBJType.FLOAT2: gl.uniform2fv(loc, v); break;
				case PBJType.FLOAT3: gl.uniform3fv(loc, v); break;
				case PBJType.FLOAT4: gl.uniform4fv(loc, v); break;
				case PBJType.FLOAT2X2: gl.uniformMatrix2fv(loc, false, v); break;
				case PBJType.FLOAT3X3: gl.uniformMatrix3fv(loc, false, v); break;
				case PBJType.FLOAT4X4: gl.uniformMatrix4fv(loc, false, v); break;
				case PBJType.INT:
				case PBJType.BOOL: gl.uniform1i(loc, v[0]); break;
				case PBJType.INT2:
				case PBJType.BOOL2: gl.uniform2iv(loc, v); break;
				case PBJType.INT3:
				case PBJType.BOOL3: gl.uniform3iv(loc, v); break;
				case PBJType.INT4:
				case PBJType.BOOL4: gl.uniform4iv(loc, v); break;
			}
		}

		// Upload and bind input textures.
		for (let i = 0; i < texIndices.length; i++) {
			const s = opts.samplers[texIndices[i]];
			if (!s || s.width <= 0 || s.height <= 0) {
				if (entry.uTexRect[i]) gl.uniform4f(entry.uTexRect[i], 0, 0, 0, 0);
				if (entry.uTexInvSize[i]) gl.uniform2f(entry.uTexInvSize[i], 1, 1);
				continue;
			}
			gl.activeTexture(gl.TEXTURE0 + i);
			this._upload(i, s);
			if (entry.uTexRect[i]) gl.uniform4f(entry.uTexRect[i], 0, 0, s.width, s.height);
			if (entry.uTexInvSize[i]) gl.uniform2f(entry.uTexInvSize[i], 1 / s.width, 1 / s.height);
		}
		gl.activeTexture(gl.TEXTURE0);

		gl.drawArrays(gl.TRIANGLES, 0, 6);
		return true;
	}

	// Upload into the texture for unit i, reusing its storage when the size matches.
	private _upload(i: number, s: PBJSampler): void {
		const gl = this._gl!;
		let glTex = this._inputTextures[i] || null;
		if (!glTex) {
			glTex = this._inputTextures[i] = createTex(gl);
		} else {
			gl.bindTexture(gl.TEXTURE_2D, glTex);
		}

		let data: Float32Array | Uint8Array = s.data;
		let type: number = gl.FLOAT;
		let internalFmt: number = this._isWebGL2 ? (<WebGL2RenderingContext> gl).RGBA32F : gl.RGBA;
		if (!this._canFloatTex) {
			const count = s.width * s.height * 4;
			const u8 = new Uint8Array(count);
			const d = s.data;
			for (let k = 0; k < count; k++) {
				const val = d[k];
				u8[k] = val <= 0 ? 0 : (val >= 1 ? 255 : Math.round(val * 255));
			}
			data = u8;
			type = gl.UNSIGNED_BYTE;
			internalFmt = gl.RGBA;
		}

		if (this._inputW[i] === s.width && this._inputH[i] === s.height) {
			gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, s.width, s.height, gl.RGBA, type, data);
		} else {
			gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, s.width, s.height, 0, gl.RGBA, type, data);
			this._inputW[i] = s.width;
			this._inputH[i] = s.height;
		}
	}

	private _floatScratch(len: number): Float32Array {
		if (!this._readF32 || this._readF32.length < len) this._readF32 = new Float32Array(len);
		return this._readF32;
	}

	// The returned buffer is reused by the next call.
	public evaluateRGBA8(program: PBJProgram, opts: PBJEvalOptions): Uint8Array | null {
		if (!Settings.ENABLE_PIXELBENDER_WEBGL) return null;
		const width = opts.width | 0;
		const height = opts.height | 0;
		if (width <= 0 || height <= 0) return new Uint8Array(0);
		if (!this._draw(program, opts, false)) return null;

		const gl = this._gl!;
		const len = width * height * 4;
		if (!this._readU8 || this._readU8.length !== len) this._readU8 = new Uint8Array(len);
		gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, this._readU8);
		return this._readU8;
	}

	// With reuse set, the returned buffer may be overwritten by the next call.
	public evaluateFloat(program: PBJProgram, opts: PBJEvalOptions, reuse: boolean = false): Float32Array | null {
		if (!Settings.ENABLE_PIXELBENDER_WEBGL) return null;
		const width = opts.width | 0;
		const height = opts.height | 0;
		const outChannels = pbjTypeComponentCount(program.outParam.type) || 4;
		if (width <= 0 || height <= 0) return new Float32Array(0);
		if (!this._draw(program, opts, true)) return null;

		const gl = this._gl!;
		const count = width * height;
		if (reuse && outChannels <= 4) {
			const buf = this._floatScratch(count * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, buf);
			if (outChannels < 4) packFromRGBA(buf, 0, buf, count, outChannels);
			return buf.subarray(0, count * outChannels);
		}
		if (outChannels === 4) {
			const out = new Float32Array(count * 4);
			gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, out);
			return out;
		}
		const rgba = this._floatScratch(count * 4);
		gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, rgba);
		const packed = new Float32Array(count * outChannels);
		packFromRGBA(rgba, 0, packed, count, outChannels);
		return packed;
	}
}

const _runner = new PBJWebGLRunner();

export function evaluatePBJWebGLRGBA8(program: PBJProgram, opts: PBJEvalOptions): Uint8Array | null {
	return _runner.evaluateRGBA8(program, opts);
}

export function evaluatePBJWebGLFloat(program: PBJProgram, opts: PBJEvalOptions, reuse: boolean = false): Float32Array | null {
	return _runner.evaluateFloat(program, opts, reuse);
}
