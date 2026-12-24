import { ByteArray, Float64Vector, Multiname, NamespaceType } from '@awayfl/avm2';
import { EventDispatcher } from '../events/EventDispatcher';
import { BitmapData } from '../display/BitmapData';
import { Matrix3D } from '../geom/Matrix3D';
import { Rectangle } from '../geom/Rectangle';
import { Program3D } from './Program3D';
import { VertexBuffer3D } from './VertexBuffer3D';
import { IndexBuffer3D } from './IndexBuffer3D';
import { TextureBase } from './textures/TextureBase';
import { Texture } from './textures/Texture';
import { RectangleTexture } from './textures/RectangleTexture';
import { CubeTexture } from './textures/CubeTexture';
import { VideoTexture } from './textures/VideoTexture';
import { Context3DBlendFactor } from './Context3DBlendFactor';
import { Context3DClearMask } from './Context3DClearMask';
import { Context3DCompareMode } from './Context3DCompareMode';
import { Context3DProgramType } from './Context3DProgramType';
import { Context3DStencilAction } from './Context3DStencilAction';
import { Context3DTriangleFace } from './Context3DTriangleFace';
import { Context3DVertexBufferFormat } from './Context3DVertexBufferFormat';
import { Context3DBufferUsage } from './Context3DBufferUsage';

interface IVertexBinding {
	buffer: VertexBuffer3D;
	offset: number;
	format: string;
}

interface ISamplerState {
	wrap: string;
	filter: string;
	mipfilter: string;
}

function mapBlendFactor(gl: WebGLRenderingContext, f: string): number {
	switch (f) {
		case Context3DBlendFactor.ZERO: return gl.ZERO;
		case Context3DBlendFactor.ONE: return gl.ONE;
		case Context3DBlendFactor.SOURCE_COLOR: return gl.SRC_COLOR;
		case Context3DBlendFactor.ONE_MINUS_SOURCE_COLOR: return gl.ONE_MINUS_SRC_COLOR;
		case Context3DBlendFactor.SOURCE_ALPHA: return gl.SRC_ALPHA;
		case Context3DBlendFactor.ONE_MINUS_SOURCE_ALPHA: return gl.ONE_MINUS_SRC_ALPHA;
		case Context3DBlendFactor.DESTINATION_ALPHA: return gl.DST_ALPHA;
		case Context3DBlendFactor.ONE_MINUS_DESTINATION_ALPHA: return gl.ONE_MINUS_DST_ALPHA;
		case Context3DBlendFactor.DESTINATION_COLOR: return gl.DST_COLOR;
		case Context3DBlendFactor.ONE_MINUS_DESTINATION_COLOR: return gl.ONE_MINUS_DST_COLOR;
		default: return gl.ONE;
	}
}

function mapCompareMode(gl: WebGLRenderingContext, m: string): number {
	switch (m) {
		case Context3DCompareMode.ALWAYS: return gl.ALWAYS;
		case Context3DCompareMode.NEVER: return gl.NEVER;
		case Context3DCompareMode.LESS: return gl.LESS;
		case Context3DCompareMode.LESS_EQUAL: return gl.LEQUAL;
		case Context3DCompareMode.EQUAL: return gl.EQUAL;
		case Context3DCompareMode.GREATER_EQUAL: return gl.GEQUAL;
		case Context3DCompareMode.GREATER: return gl.GREATER;
		case Context3DCompareMode.NOT_EQUAL: return gl.NOTEQUAL;
		default: return gl.LESS;
	}
}

function mapStencilAction(gl: WebGLRenderingContext, a: string): number {
	switch (a) {
		case Context3DStencilAction.KEEP: return gl.KEEP;
		case Context3DStencilAction.ZERO: return gl.ZERO;
		case Context3DStencilAction.SET: return gl.REPLACE;
		case Context3DStencilAction.INCREMENT_SATURATE: return gl.INCR;
		case Context3DStencilAction.DECREMENT_SATURATE: return gl.DECR;
		case Context3DStencilAction.INVERT: return gl.INVERT;
		case Context3DStencilAction.INCREMENT_WRAP: return gl.INCR_WRAP;
		case Context3DStencilAction.DECREMENT_WRAP: return gl.DECR_WRAP;
		default: return gl.KEEP;
	}
}

const CONTEXT3D_DISPOSED_ERROR = {
	code: 3694,
	message: 'The object was disposed by an earlier call of dispose() on it.',
};

export class Context3D extends EventDispatcher {
	static axClass: any;
	static classInitializer: any = null;

	public static get supportsVideoTexture(): boolean {
		return false;
	}

	public _gl: WebGLRenderingContext = null;
	public _canvas: HTMLCanvasElement = null;
	public _stage3D: any = null;
	public _isWebGL2: boolean = false;

	private _driverInfo: string = 'Disposed';
	private _profile: string = 'baseline';
	private _enableErrorChecking: boolean = false;
	private _backBufferWidth: number = 0;
	private _backBufferHeight: number = 0;
	private _maxBackBufferWidth: number = 4096;
	private _maxBackBufferHeight: number = 4096;
	private _enableDepthAndStencil: boolean = true;

	private _program: Program3D = null;
	private _vc: Float32Array = new Float32Array(256 * 4);
	private _fc: Float32Array = new Float32Array(128 * 4);
	private _vcDirty: boolean = true;
	private _fcDirty: boolean = true;

	private _vertexBuffers: (IVertexBinding | null)[] = new Array(8).fill(null);
	private _textures: (TextureBase | null)[] = new Array(8).fill(null);
	private _samplerStates: (ISamplerState | null)[] = new Array(8).fill(null);

	private _colorMask: [boolean, boolean, boolean, boolean] = [true, true, true, true];
	private _depthMask: boolean = true;
	private _cullFace: string = Context3DTriangleFace.NONE;
	private _stencilRef: number = 0;
	private _stencilReadMask: number = 0xff;
	private _stencilWriteMask: number = 0xff;
	private _stencilFrontCompare: string = Context3DCompareMode.ALWAYS;
	private _stencilBackCompare: string = Context3DCompareMode.ALWAYS;
	private _scissorRect: Rectangle = null;
	private _renderTarget: TextureBase = null;
	private _renderTargetWidth: number = 0;
	private _renderTargetHeight: number = 0;
	private _resources: Set<{ dispose(): void }> = new Set();

	constructor() {
		super();
	}

	public _init(
		stage3D: any,
		canvas: HTMLCanvasElement,
		gl: WebGLRenderingContext,
		isWebGL2: boolean,
		profile: string
	): void {
		this._stage3D = stage3D;
		this._canvas = canvas;
		this._gl = gl;
		this._isWebGL2 = isWebGL2;
		this._profile = profile;
		this._driverInfo = isWebGL2 ? 'OpenGL (WebGL2)' : 'OpenGL (WebGL1)';
		this._enableErrorChecking = false;
		this._backBufferWidth = 0;
		this._backBufferHeight = 0;
		this._enableDepthAndStencil = true;
		this._program = null;
		this._vc = new Float32Array(256 * 4);
		this._fc = new Float32Array(128 * 4);
		this._vcDirty = true;
		this._fcDirty = true;
		this._vertexBuffers = new Array(8).fill(null);
		this._textures = new Array(8).fill(null);
		this._samplerStates = new Array(8).fill(null);
		this._colorMask = [true, true, true, true];
		this._depthMask = true;
		this._cullFace = Context3DTriangleFace.NONE;
		this._stencilRef = 0;
		this._stencilReadMask = 0xff;
		this._stencilWriteMask = 0xff;
		this._stencilFrontCompare = Context3DCompareMode.ALWAYS;
		this._stencilBackCompare = Context3DCompareMode.ALWAYS;
		this._scissorRect = null;
		this._renderTarget = null;
		this._renderTargetWidth = 0;
		this._renderTargetHeight = 0;
		this._resources = new Set();

		const maxRb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) || 4096;
		this._maxBackBufferWidth = Math.min(4096, maxRb);
		this._maxBackBufferHeight = Math.min(4096, maxRb);

		// Flash Stage3D uses CW front-facing triangles on backbuffer
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.frontFace(gl.CW);
		gl.disable(gl.SCISSOR_TEST);
		gl.disable(gl.CULL_FACE);
		gl.disable(gl.STENCIL_TEST);
		gl.colorMask(true, true, true, true);
		gl.stencilMask(0xff);
		gl.enable(gl.DEPTH_TEST);
		gl.depthFunc(gl.LESS);
		gl.depthMask(true);
		gl.enable(gl.BLEND);
		gl.blendFunc(gl.ONE, gl.ZERO);
	}

	public get driverInfo(): string { return this._driverInfo; }
	public get profile(): string { return this._profile; }
	public get backBufferWidth(): number { return this._backBufferWidth; }
	public get backBufferHeight(): number { return this._backBufferHeight; }
	public get maxBackBufferWidth(): number { return this._maxBackBufferWidth; }
	public set maxBackBufferWidth(value: number) { this._maxBackBufferWidth = value | 0; }
	public get maxBackBufferHeight(): number { return this._maxBackBufferHeight; }
	public set maxBackBufferHeight(value: number) { this._maxBackBufferHeight = value | 0; }
	public get totalGPUMemory(): number { return 0; }

	public get enableErrorChecking(): boolean { return this._enableErrorChecking; }
	public set enableErrorChecking(value: boolean) { this._enableErrorChecking = !!value; }

	public configureBackBuffer(
		width: number,
		height: number,
		_antiAlias: number,
		enableDepthAndStencil: boolean = true,
		_wantsBestResolution: boolean = false,
		_wantsBestResolutionOnBrowserZoom: boolean = false
	): void {
		if (!this._gl || !this._canvas) return;
		const w = Math.max(1, width | 0);
		const h = Math.max(1, height | 0);
		this._backBufferWidth = w;
		this._backBufferHeight = h;
		this._enableDepthAndStencil = !!enableDepthAndStencil;

		if (this._canvas.width !== w || this._canvas.height !== h) {
			this._canvas.width = w;
			this._canvas.height = h;
		}

		if (!this._renderTarget) {
			this._gl.viewport(0, 0, w, h);
		}
		if (this._stage3D && this._stage3D._onBackBufferConfigured) {
			this._stage3D._onBackBufferConfigured(w, h);
		}
		if (this._scissorRect) {
			this._applyScissor();
		}
	}

	public clear(
		red: number = 0,
		green: number = 0,
		blue: number = 0,
		alpha: number = 1,
		depth: number = 1,
		stencil: number = 0,
		mask: number = Context3DClearMask.ALL
	): void {
		const gl = this._gl;
		if (!gl) return;

		let glMask = 0;
		if (mask & Context3DClearMask.COLOR) {
			glMask |= gl.COLOR_BUFFER_BIT;
			gl.clearColor(+red, +green, +blue, +alpha);
			gl.colorMask(true, true, true, true);
		}
		const hasDepthStencil = this._renderTarget
			? this._renderTarget._fboHasDepthStencil
			: this._enableDepthAndStencil;
		if ((mask & Context3DClearMask.DEPTH) && hasDepthStencil) {
			glMask |= gl.DEPTH_BUFFER_BIT;
			gl.clearDepth(+depth);
			gl.depthMask(true);
		}
		if ((mask & Context3DClearMask.STENCIL) && hasDepthStencil) {
			glMask |= gl.STENCIL_BUFFER_BIT;
			gl.clearStencil(stencil | 0);
			gl.stencilMask(0xff);
		}

		if (glMask) {
			if (this._scissorRect) gl.disable(gl.SCISSOR_TEST);
			gl.clear(glMask);
			if (this._scissorRect) gl.enable(gl.SCISSOR_TEST);
		}

		// Restore write masks after clear
		if (mask & Context3DClearMask.COLOR) {
			gl.colorMask(this._colorMask[0], this._colorMask[1], this._colorMask[2], this._colorMask[3]);
		}
		if (mask & Context3DClearMask.DEPTH) {
			gl.depthMask(this._depthMask);
		}
		if (mask & Context3DClearMask.STENCIL) {
			gl.stencilMask(this._stencilWriteMask);
		}
	}

	public present(): void {
		if (!this._gl) return;
		if (this._renderTarget) {
			this.setRenderToBackBuffer();
		}
		this._gl.flush();
	}

	private _requireGL(): WebGLRenderingContext {
		if (!this._gl) {
			this.sec.throwError('Error', CONTEXT3D_DISPOSED_ERROR);
		}
		return this._gl;
	}

	public dispose(recreate: boolean = true): void {
		if (!this._gl) return;
		const gl = this._gl;

		if (this._resources) {
			this._resources.forEach((res) => res.dispose());
			this._resources.clear();
		}

		// Reset GL state so a recreated Context3D starts clean
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.bindBuffer(gl.ARRAY_BUFFER, null);
		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
		gl.useProgram(null);
		for (let i = 0; i < 8; i++) {
			gl.disableVertexAttribArray(i);
			gl.activeTexture(gl.TEXTURE0 + i);
			gl.bindTexture(gl.TEXTURE_2D, null);
			gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
		}
		gl.disable(gl.SCISSOR_TEST);
		gl.disable(gl.CULL_FACE);
		gl.disable(gl.STENCIL_TEST);
		gl.colorMask(true, true, true, true);
		gl.depthMask(true);
		gl.stencilMask(0xff);
		gl.stencilFuncSeparate(gl.FRONT_AND_BACK, gl.ALWAYS, 0, 0xff);
		gl.stencilOpSeparate(gl.FRONT_AND_BACK, gl.KEEP, gl.KEEP, gl.KEEP);

		this._program = null;
		this._renderTarget = null;
		this._scissorRect = null;
		this._vertexBuffers.fill(null);
		this._textures.fill(null);
		this._samplerStates.fill(null);
		this._driverInfo = 'Disposed';
		this._gl = null;
		if (this._stage3D && this._stage3D._onContextDisposed) {
			this._stage3D._onContextDisposed(recreate, this._profile);
		}
	}

	public createProgram(): Program3D {
		const gl = this._requireGL();
		const p = this.sec.system.getClass(Multiname.FromFQNString('flash.display3D.Program3D', NamespaceType.Public)).axConstruct([]) as unknown as Program3D;
		p._init(gl);
		this._resources.add(p);
		return p;
	}

	public createVertexBuffer(
		numVertices: number,
		data32PerVertex: number,
		bufferUsage: string = Context3DBufferUsage.STATIC_DRAW
	): VertexBuffer3D {
		const gl = this._requireGL();
		const vb = this.sec.system.getClass(Multiname.FromFQNString('flash.display3D.VertexBuffer3D', NamespaceType.Public)).axConstruct([]) as unknown as VertexBuffer3D;
		const usage = bufferUsage === Context3DBufferUsage.DYNAMIC_DRAW
			? gl.DYNAMIC_DRAW
			: gl.STATIC_DRAW;
		vb._init(gl, numVertices, data32PerVertex, usage);
		this._resources.add(vb);
		return vb;
	}

	public createIndexBuffer(
		numIndices: number,
		bufferUsage: string = Context3DBufferUsage.STATIC_DRAW
	): IndexBuffer3D {
		const gl = this._requireGL();
		const ib = this.sec.system.getClass(Multiname.FromFQNString('flash.display3D.IndexBuffer3D', NamespaceType.Public)).axConstruct([]) as unknown as IndexBuffer3D;
		const usage = bufferUsage === Context3DBufferUsage.DYNAMIC_DRAW
			? gl.DYNAMIC_DRAW
			: gl.STATIC_DRAW;
		ib._init(gl, numIndices, usage);
		this._resources.add(ib);
		return ib;
	}

	public createTexture(
		width: number,
		height: number,
		format: string,
		optimizeForRenderToTexture: boolean,
		_streamingLevels: number = 0
	): Texture {
		const gl = this._requireGL();
		const t = this.sec.system.getClass(Multiname.FromFQNString('flash.display3D.textures.Texture', NamespaceType.Public)).axConstruct([]) as unknown as Texture;
		t._initTexture(gl, gl.TEXTURE_2D, width, height, format, optimizeForRenderToTexture, false);
		this._resources.add(t);
		return t;
	}

	public createRectangleTexture(
		width: number,
		height: number,
		format: string,
		optimizeForRenderToTexture: boolean
	): RectangleTexture {
		const gl = this._requireGL();
		const t = this.sec.system.getClass(Multiname.FromFQNString('flash.display3D.textures.RectangleTexture', NamespaceType.Public)).axConstruct([]) as unknown as RectangleTexture;
		t._initTexture(gl, gl.TEXTURE_2D, width, height, format, optimizeForRenderToTexture, true);
		this._resources.add(t);
		return t;
	}

	public createCubeTexture(
		size: number,
		format: string,
		optimizeForRenderToTexture: boolean,
		_streamingLevels: number = 0
	): CubeTexture {
		const gl = this._requireGL();
		const t = this.sec.system.getClass(Multiname.FromFQNString('flash.display3D.textures.CubeTexture', NamespaceType.Public)).axConstruct([]) as unknown as CubeTexture;
		t._initTexture(gl, gl.TEXTURE_CUBE_MAP, size, size, format, optimizeForRenderToTexture, false);
		this._resources.add(t);
		return t;
	}

	public createVideoTexture(): VideoTexture {
		this._requireGL();
		return this.sec.system.getClass(Multiname.FromFQNString('flash.display3D.textures.VideoTexture', NamespaceType.Public)).axConstruct([]) as unknown as VideoTexture;
	}

	public setProgram(program: Program3D): void {
		this._program = program;
		if (this._gl && program && program._program) {
			this._gl.useProgram(program._program);
			this._vcDirty = true;
			this._fcDirty = true;
		}
	}

	public setProgramConstantsFromVector(
		programType: string,
		firstRegister: number,
		data: Float64Vector,
		numRegisters: number = -1
	): void {
		if (!data) return;
		const view = (data as any)._view ? (data as any)._view() : null;
		const dataLen = view ? view.length : data.length;
		const count = numRegisters < 0 ? Math.floor(dataLen / 4) : (numRegisters | 0);
		if (count <= 0) return;

		const isVertex = programType === Context3DProgramType.VERTEX;
		const dst = isVertex ? this._vc : this._fc;
		const dstOff = (firstRegister | 0) * 4;
		const floats = count * 4;

		if (view) {
			for (let i = 0; i < floats; i++) {
				dst[dstOff + i] = view[i];
			}
		} else {
			for (let i = 0; i < floats; i++) {
				dst[dstOff + i] = +data.axGetPublicProperty(i);
			}
		}

		if (isVertex) this._vcDirty = true;
		else this._fcDirty = true;
	}

	public setProgramConstantsFromMatrix(
		programType: string,
		firstRegister: number,
		matrix: Matrix3D,
		transposedMatrix: boolean = false
	): void {
		if (!matrix || !matrix.adaptee) return;
		const raw = matrix.adaptee._rawData;
		const isVertex = programType === Context3DProgramType.VERTEX;
		const dst = isVertex ? this._vc : this._fc;
		const o = (firstRegister | 0) * 4;

		if (transposedMatrix) {
			dst[o + 0] = raw[0];  dst[o + 1] = raw[4];  dst[o + 2] = raw[8];   dst[o + 3] = raw[12];
			dst[o + 4] = raw[1];  dst[o + 5] = raw[5];  dst[o + 6] = raw[9];   dst[o + 7] = raw[13];
			dst[o + 8] = raw[2];  dst[o + 9] = raw[6];  dst[o + 10] = raw[10]; dst[o + 11] = raw[14];
			dst[o + 12] = raw[3]; dst[o + 13] = raw[7]; dst[o + 14] = raw[11]; dst[o + 15] = raw[15];
		} else {
			for (let i = 0; i < 16; i++) {
				dst[o + i] = raw[i];
			}
		}

		if (isVertex) this._vcDirty = true;
		else this._fcDirty = true;
	}

	public setProgramConstantsFromByteArray(
		programType: string,
		firstRegister: number,
		numRegisters: number,
		data: ByteArray,
		byteArrayOffset: number
	): void {
		if (!data || numRegisters <= 0) return;
		const raw = data.getBytes();
		const dv = new DataView(raw.buffer, raw.byteOffset + (byteArrayOffset | 0), (numRegisters | 0) * 16);
		const isVertex = programType === Context3DProgramType.VERTEX;
		const dst = isVertex ? this._vc : this._fc;
		const o = (firstRegister | 0) * 4;
		const floats = (numRegisters | 0) * 4;

		for (let i = 0; i < floats; i++) {
			dst[o + i] = dv.getFloat32(i * 4, true);
		}

		if (isVertex) this._vcDirty = true;
		else this._fcDirty = true;
	}

	public setVertexBufferAt(
		index: number,
		buffer: VertexBuffer3D,
		bufferOffset: number = 0,
		format: string = Context3DVertexBufferFormat.FLOAT_4
	): void {
		const idx = index | 0;
		if (idx < 0 || idx >= 8) return;
		this._vertexBuffers[idx] = buffer
			? { buffer, offset: bufferOffset | 0, format }
			: null;
	}

	public setTextureAt(sampler: number, texture: TextureBase): void {
		const idx = sampler | 0;
		if (idx < 0 || idx >= 8) return;
		this._textures[idx] = texture || null;
	}

	// Private native hooks called by playerglobal.abcs Context3D.setTextureAt
	public setTextureInternal(sampler: number, texture: Texture): void {
		this.setTextureAt(sampler, texture);
	}

	public setCubeTextureInternal(sampler: number, texture: CubeTexture): void {
		this.setTextureAt(sampler, texture);
	}

	public setRectangleTextureInternal(sampler: number, texture: RectangleTexture): void {
		this.setTextureAt(sampler, texture);
	}

	public setVideoTextureInternal(sampler: number, texture: VideoTexture): void {
		this.setTextureAt(sampler, texture);
	}

	public setSamplerStateAt(
		sampler: number,
		wrap: string,
		filter: string,
		mipfilter: string
	): void {
		const idx = sampler | 0;
		if (idx < 0 || idx >= 8) return;
		this._samplerStates[idx] = { wrap, filter, mipfilter };
	}

	public setBlendFactors(sourceFactor: string, destinationFactor: string): void {
		const gl = this._gl;
		if (!gl) return;
		gl.enable(gl.BLEND);
		gl.blendFunc(mapBlendFactor(gl, sourceFactor), mapBlendFactor(gl, destinationFactor));
	}

	public setColorMask(red: boolean, green: boolean, blue: boolean, alpha: boolean): void {
		this._colorMask[0] = !!red;
		this._colorMask[1] = !!green;
		this._colorMask[2] = !!blue;
		this._colorMask[3] = !!alpha;
		if (this._gl) {
			this._gl.colorMask(this._colorMask[0], this._colorMask[1], this._colorMask[2], this._colorMask[3]);
		}
	}

	public setDepthTest(depthMask: boolean, passCompareMode: string): void {
		const gl = this._gl;
		this._depthMask = !!depthMask;
		if (!gl) return;
		gl.enable(gl.DEPTH_TEST);
		gl.depthMask(this._depthMask);
		gl.depthFunc(mapCompareMode(gl, passCompareMode));
	}

	public setCulling(triangleFaceToCull: string): void {
		const gl = this._gl;
		this._cullFace = triangleFaceToCull;
		if (!gl) return;
		if (triangleFaceToCull === Context3DTriangleFace.NONE) {
			gl.disable(gl.CULL_FACE);
			return;
		}
		gl.enable(gl.CULL_FACE);
		switch (triangleFaceToCull) {
			case Context3DTriangleFace.BACK:
				gl.cullFace(gl.BACK);
				break;
			case Context3DTriangleFace.FRONT:
				gl.cullFace(gl.FRONT);
				break;
			case Context3DTriangleFace.FRONT_AND_BACK:
				gl.cullFace(gl.FRONT_AND_BACK);
				break;
		}
	}

	public setStencilActions(
		triangleFace: string = Context3DTriangleFace.FRONT_AND_BACK,
		compareMode: string = Context3DCompareMode.ALWAYS,
		actionOnBothPass: string = Context3DStencilAction.KEEP,
		actionOnDepthFail: string = Context3DStencilAction.KEEP,
		actionOnDepthPassStencilFail: string = Context3DStencilAction.KEEP
	): void {
		const gl = this._gl;
		if (!gl) return;
		const isDefault =
			compareMode === Context3DCompareMode.ALWAYS &&
			actionOnBothPass === Context3DStencilAction.KEEP &&
			actionOnDepthFail === Context3DStencilAction.KEEP &&
			actionOnDepthPassStencilFail === Context3DStencilAction.KEEP;

		if (isDefault) {
			gl.disable(gl.STENCIL_TEST);
		} else {
			gl.enable(gl.STENCIL_TEST);
		}

		const face = triangleFace === Context3DTriangleFace.FRONT
			? gl.FRONT
			: triangleFace === Context3DTriangleFace.BACK
				? gl.BACK
				: gl.FRONT_AND_BACK;

		if (face === gl.FRONT || face === gl.FRONT_AND_BACK) {
			this._stencilFrontCompare = compareMode;
		}
		if (face === gl.BACK || face === gl.FRONT_AND_BACK) {
			this._stencilBackCompare = compareMode;
		}

		gl.stencilFuncSeparate(face, mapCompareMode(gl, compareMode), this._stencilRef, this._stencilReadMask);
		gl.stencilOpSeparate(
			face,
			mapStencilAction(gl, actionOnDepthPassStencilFail),
			mapStencilAction(gl, actionOnDepthFail),
			mapStencilAction(gl, actionOnBothPass)
		);
	}

	public setStencilReferenceValue(
		referenceValue: number,
		readMask: number = 0xff,
		writeMask: number = 0xff
	): void {
		this._stencilRef = referenceValue & 0xff;
		this._stencilReadMask = readMask & 0xff;
		this._stencilWriteMask = writeMask & 0xff;
		if (this._gl) {
			const gl = this._gl;
			gl.stencilMask(this._stencilWriteMask);
			gl.stencilFuncSeparate(gl.FRONT, mapCompareMode(gl, this._stencilFrontCompare), this._stencilRef, this._stencilReadMask);
			gl.stencilFuncSeparate(gl.BACK, mapCompareMode(gl, this._stencilBackCompare), this._stencilRef, this._stencilReadMask);
		}
	}

	public setScissorRectangle(rectangle: Rectangle): void {
		this._scissorRect = rectangle ? rectangle.clone() : null;
		this._applyScissor();
	}

	private _applyScissor(): void {
		const gl = this._gl;
		if (!gl) return;
		if (!this._scissorRect) {
			gl.disable(gl.SCISSOR_TEST);
			return;
		}
		gl.enable(gl.SCISSOR_TEST);
		const r = this._scissorRect;
		const targetH = this._renderTarget ? this._renderTargetHeight : this._backBufferHeight;
		const glY = this._renderTarget ? (r.y | 0) : ((targetH - (r.y + r.height)) | 0);
		gl.scissor(r.x | 0, glY, Math.max(0, r.width | 0), Math.max(0, r.height | 0));
	}

	public setRenderToTexture(
		texture: TextureBase,
		enableDepthAndStencil: boolean = false,
		antiAlias: number = 0,
		surfaceSelector: number = 0,
		colorOutputIndex: number = 0
	): void {
		this.setRenderToTextureInternal(texture, 0, enableDepthAndStencil, antiAlias, surfaceSelector, colorOutputIndex);
	}

	public setRenderToTextureInternal(
		texture: TextureBase,
		_targetType: number,
		enableDepthAndStencil: boolean = false,
		_antiAlias: number = 0,
		surfaceSelector: number = 0,
		_colorOutputIndex: number = 0
	): void {
		const gl = this._gl;
		if (!gl || !texture) return;
		this._regenerateRenderTargetMipmaps(texture);
		this._renderTarget = texture;
		this._renderTargetWidth = texture._width;
		this._renderTargetHeight = texture._height;
		texture._getFramebuffer(surfaceSelector, enableDepthAndStencil);
		gl.viewport(0, 0, texture._width, texture._height);
		// RTT flips Y, so reverse winding to preserve front/back culling
		gl.frontFace(gl.CCW);
		if (this._scissorRect) this._applyScissor();
	}

	// Flash regenerates mipmaps of a render target when it stops being rendered to
	private _regenerateRenderTargetMipmaps(next: TextureBase): void {
		const prev: any = this._renderTarget;
		if (prev && prev !== next && prev._hasMipmaps && prev._optimizeForRenderToTexture && prev._glTexture) {
			const gl = this._gl;
			gl.bindTexture(prev._target, prev._glTexture);
			gl.generateMipmap(prev._target);
		}
	}

	public setRenderToBackBuffer(): void {
		const gl = this._gl;
		if (!gl) return;
		this._regenerateRenderTargetMipmaps(null);
		this._renderTarget = null;
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, this._backBufferWidth, this._backBufferHeight);
		gl.frontFace(gl.CW);
		if (this._scissorRect) this._applyScissor();
	}

	private _applySamplerParams(gl: WebGLRenderingContext, tex: TextureBase, samplerIdx: number, agalSampler: any): void {
		const target = tex._target;
		const ignoreSampler = agalSampler && ((agalSampler.special & 4) !== 0);
		const explicit = this._samplerStates[samplerIdx];

		let wrapS = gl.CLAMP_TO_EDGE;
		let wrapT = gl.CLAMP_TO_EDGE;
		let minFilter = gl.LINEAR;
		let magFilter = gl.LINEAR;

		if (ignoreSampler && explicit) {
			if (!tex._isRectangle) {
				if (explicit.wrap === 'repeat') {
					wrapS = gl.REPEAT; wrapT = gl.REPEAT;
				} else if (explicit.wrap === 'clamp_u_repeat_v') {
					wrapS = gl.CLAMP_TO_EDGE; wrapT = gl.REPEAT;
				} else if (explicit.wrap === 'repeat_u_clamp_v') {
					wrapS = gl.REPEAT; wrapT = gl.CLAMP_TO_EDGE;
				}
			}
			const isNearest = explicit.filter === 'nearest';
			magFilter = isNearest ? gl.NEAREST : gl.LINEAR;
			if (tex._hasMipmaps && !tex._isRectangle && explicit.mipfilter !== 'mipnone') {
				if (explicit.mipfilter === 'mipnearest') {
					minFilter = isNearest ? gl.NEAREST_MIPMAP_NEAREST : gl.LINEAR_MIPMAP_NEAREST;
				} else {
					minFilter = isNearest ? gl.NEAREST_MIPMAP_LINEAR : gl.LINEAR_MIPMAP_LINEAR;
				}
			} else {
				minFilter = magFilter;
			}
		} else if (agalSampler) {
			// AGAL sampler flags: wrap 0=clamp, 1=repeat; filter 0=nearest, 1=linear; mipmap 0=none, 1=nearest, 2=linear
			if (!tex._isRectangle && agalSampler.wrap === 1) {
				wrapS = gl.REPEAT;
				wrapT = gl.REPEAT;
			}
			const isNearest = agalSampler.filter === 0;
			magFilter = isNearest ? gl.NEAREST : gl.LINEAR;
			if (tex._hasMipmaps && !tex._isRectangle && agalSampler.mipmap > 0) {
				if (agalSampler.mipmap === 1) {
					minFilter = isNearest ? gl.NEAREST_MIPMAP_NEAREST : gl.LINEAR_MIPMAP_NEAREST;
				} else {
					minFilter = isNearest ? gl.NEAREST_MIPMAP_LINEAR : gl.LINEAR_MIPMAP_LINEAR;
				}
			} else {
				minFilter = magFilter;
			}
		}

		gl.texParameteri(target, gl.TEXTURE_WRAP_S, wrapS);
		gl.texParameteri(target, gl.TEXTURE_WRAP_T, wrapT);
		gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, minFilter);
		gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, magFilter);
	}

	public drawTriangles(
		indexBuffer: IndexBuffer3D,
		firstIndex: number = 0,
		numTriangles: number = -1
	): void {
		const gl = this._gl;
		const prog = this._program;
		if (!gl || !prog || !prog._program || !indexBuffer || !indexBuffer._buffer) return;

		gl.useProgram(prog._program);

		if (prog._rttFlipYLoc !== null) {
			gl.uniform1f(prog._rttFlipYLoc, this._renderTarget ? -1.0 : 1.0);
		}
		if (this._vcDirty && prog._vcLoc !== null && prog._vcCount > 0) {
			gl.uniform4fv(prog._vcLoc, this._vc.subarray(0, prog._vcCount * 4));
			this._vcDirty = false;
		}
		if (this._fcDirty && prog._fcLoc !== null && prog._fcCount > 0) {
			gl.uniform4fv(prog._fcLoc, this._fc.subarray(0, prog._fcCount * 4));
			this._fcDirty = false;
		}

		// Bind vertex attributes
		for (let i = 0; i < 8; i++) {
			const loc = prog._attrLocs[i];
			const binding = this._vertexBuffers[i];
			if (loc < 0 || !binding || !binding.buffer || !binding.buffer._buffer) {
				gl.disableVertexAttribArray(i);
				continue;
			}
			gl.bindBuffer(gl.ARRAY_BUFFER, binding.buffer._buffer);
			gl.enableVertexAttribArray(loc);
			const stride = binding.buffer._data32PerVertex * 4;
			const offset = binding.offset * 4;
			switch (binding.format) {
				case Context3DVertexBufferFormat.FLOAT_1:
					gl.vertexAttribPointer(loc, 1, gl.FLOAT, false, stride, offset);
					break;
				case Context3DVertexBufferFormat.FLOAT_2:
					gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, stride, offset);
					break;
				case Context3DVertexBufferFormat.FLOAT_3:
					gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, stride, offset);
					break;
				case Context3DVertexBufferFormat.BYTES_4:
					gl.vertexAttribPointer(loc, 4, gl.UNSIGNED_BYTE, true, stride, offset);
					break;
				default:
					gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, stride, offset);
					break;
			}
		}

		// Bind textures and sampler states
		for (let i = 0; i < 8; i++) {
			const uLoc = prog._samplerLocs[i];
			if (uLoc === null || uLoc === undefined) continue;
			const tex = this._textures[i];
			gl.activeTexture(gl.TEXTURE0 + i);
			if (tex && tex._glTexture) {
				gl.bindTexture(tex._target, tex._glTexture);
				this._applySamplerParams(gl, tex, i, prog._samplers[i]);
			}
			gl.uniform1i(uLoc, i);
		}

		const first = firstIndex | 0;
		const count = numTriangles < 0 ? (indexBuffer._numIndices - first) : ((numTriangles | 0) * 3);
		if (count <= 0) return;

		gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer._buffer);
		gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, first * 2);
	}

	public drawToBitmapData(destination: BitmapData): void {
		const gl = this._gl;
		if (!gl || !destination || !destination.adaptee) return;
		const w = Math.min(destination.adaptee.width, this._renderTarget ? this._renderTargetWidth : this._backBufferWidth);
		const h = Math.min(destination.adaptee.height, this._renderTarget ? this._renderTargetHeight : this._backBufferHeight);
		if (w <= 0 || h <= 0) return;

		const flipY = !this._renderTarget;
		const readY = flipY ? (this._backBufferHeight - h) : 0;
		const raw = new Uint8Array(w * h * 4);
		gl.readPixels(0, readY, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);

		const dst = destination.adaptee.getDataInternal(true);
		const dstW = destination.adaptee.width;

		for (let y = 0; y < h; y++) {
			const srcY = flipY ? (h - 1 - y) : y;
			const srcRow = srcY * w * 4;
			const dstRow = y * dstW * 4;
			dst.set(raw.subarray(srcRow, srcRow + w * 4), dstRow);
		}
		// an opaque destination always has alpha 255
		if (!destination.transparent) {
			for (let i = 3; i < dst.length; i += 4) dst[i] = 0xff;
		}
		destination.adaptee.invalidateGPU();
	}
}
