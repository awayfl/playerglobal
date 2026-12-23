import { EventDispatcher } from '../../events/EventDispatcher';

export class TextureBase extends EventDispatcher {
	static axClass: any;
	static classInitializer: any = null;

	public _gl: WebGLRenderingContext;
	public _glTexture: WebGLTexture;
	public _target: number;
	public _width: number;
	public _height: number;
	public _format: string;
	public _optimizeForRenderToTexture: boolean;
	public _isRectangle: boolean;
	public _hasMipmaps: boolean;
	public _disposed: boolean;
	public _fbo: WebGLFramebuffer;
	public _depthStencilRB: WebGLRenderbuffer;
	public _fboHasDepthStencil: boolean;

	constructor() {
		super();
	}

	public _initTexture(
		gl: WebGLRenderingContext,
		target: number,
		width: number,
		height: number,
		format: string,
		optimizeForRenderToTexture: boolean,
		isRectangle: boolean
	): void {
		this._gl = gl;
		this._target = target;
		this._width = width | 0;
		this._height = height | 0;
		this._format = format;
		this._optimizeForRenderToTexture = !!optimizeForRenderToTexture;
		this._isRectangle = !!isRectangle;
		this._hasMipmaps = false;
		this._disposed = false;
		this._fbo = null;
		this._depthStencilRB = null;
		this._fboHasDepthStencil = false;
		this._glTexture = gl.createTexture();
		gl.bindTexture(target, this._glTexture);
		gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
		gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(target, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(target, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

		// Allocate storage for RTT textures immediately so FBO attachment is complete
		if (this._optimizeForRenderToTexture && width > 0 && height > 0) {
			if (target === gl.TEXTURE_CUBE_MAP) {
				for (let face = 0; face < 6; face++) {
					gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
				}
			} else {
				gl.texImage2D(target, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
			}
		}
	}

	public _getFramebuffer(surfaceSelector: number, enableDepthAndStencil: boolean): WebGLFramebuffer {
		const gl = this._gl;
		if (!gl || !this._glTexture) return null;
		if (!this._fbo) {
			this._fbo = gl.createFramebuffer();
		}
		gl.bindFramebuffer(gl.FRAMEBUFFER, this._fbo);
		const attachTarget = this._target === gl.TEXTURE_CUBE_MAP
			? gl.TEXTURE_CUBE_MAP_POSITIVE_X + (surfaceSelector | 0)
			: gl.TEXTURE_2D;
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, attachTarget, this._glTexture, 0);

		if (enableDepthAndStencil) {
			if (!this._depthStencilRB) {
				this._depthStencilRB = gl.createRenderbuffer();
				gl.bindRenderbuffer(gl.RENDERBUFFER, this._depthStencilRB);
				gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_STENCIL, this._width, this._height);
				gl.bindRenderbuffer(gl.RENDERBUFFER, null);
			}
			gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, this._depthStencilRB);
			this._fboHasDepthStencil = true;
		} else if (this._fboHasDepthStencil) {
			gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, null);
			this._fboHasDepthStencil = false;
		}
		return this._fbo;
	}

	public dispose(): void {
		if (this._disposed) return;
		this._disposed = true;
		const gl = this._gl;
		if (gl) {
			if (this._fbo) {
				gl.deleteFramebuffer(this._fbo);
				this._fbo = null;
			}
			if (this._depthStencilRB) {
				gl.deleteRenderbuffer(this._depthStencilRB);
				this._depthStencilRB = null;
			}
			if (this._glTexture) {
				gl.deleteTexture(this._glTexture);
				this._glTexture = null;
			}
		}
	}
}
