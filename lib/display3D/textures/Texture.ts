import { ByteArray, Multiname, NamespaceType } from '@awayfl/avm2';
import { BitmapData } from '../../display/BitmapData';
import { Event } from '../../events/Event';
import { TextureBase } from './TextureBase';

export function uploadBitmapToTarget(
	gl: WebGLRenderingContext,
	bindTarget: number,
	texTarget: number,
	glTexture: WebGLTexture,
	source: BitmapData,
	miplevel: number,
	texWidth: number,
	texHeight: number
): void {
	if (!gl || !glTexture || !source || !source.adaptee) return;
	const img = source.adaptee;
	const mip = miplevel | 0;
	const expectedW = Math.max(1, (texWidth | 0) >> mip);
	const expectedH = Math.max(1, (texHeight | 0) >> mip);
	const srcPixels = img.getDataInternal(true);
	let uploadPixels: Uint8Array | Uint8ClampedArray = srcPixels;

	if (img.width !== expectedW || img.height !== expectedH) {
		const cropped = new Uint8Array(expectedW * expectedH * 4);
		const copyW = Math.min(expectedW, img.width);
		const copyH = Math.min(expectedH, img.height);
		for (let y = 0; y < copyH; y++) {
			const sOff = y * img.width * 4;
			cropped.set(srcPixels.subarray(sOff, sOff + copyW * 4), y * expectedW * 4);
		}
		uploadPixels = cropped;
	}

	gl.bindTexture(bindTarget, glTexture);
	gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
	gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, (img as any)._unpackPMA ? 1 : 0);
	gl.texImage2D(
		texTarget,
		mip,
		gl.RGBA,
		expectedW,
		expectedH,
		0,
		gl.RGBA,
		gl.UNSIGNED_BYTE,
		uploadPixels
	);
	gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
}

export function uploadByteArrayToTarget(
	gl: WebGLRenderingContext,
	bindTarget: number,
	texTarget: number,
	glTexture: WebGLTexture,
	data: ByteArray,
	byteArrayOffset: number,
	width: number,
	height: number,
	format: string,
	miplevel: number
): void {
	if (!gl || !glTexture || !data) return;
	const w = Math.max(1, width >> (miplevel | 0));
	const h = Math.max(1, height >> (miplevel | 0));
	const raw = data.getBytes();
	const off = byteArrayOffset | 0;
	const count = w * h;
	const rgba = new Uint8Array(count * 4);

	if (format === 'bgrPacked565') {
		for (let i = 0; i < count; i++) {
			const v = raw[off + i * 2] | (raw[off + i * 2 + 1] << 8);
			const o = i * 4;
			rgba[o] = (((v >> 11) & 0x1f) * 255 / 31) | 0;
			rgba[o + 1] = (((v >> 5) & 0x3f) * 255 / 63) | 0;
			rgba[o + 2] = ((v & 0x1f) * 255 / 31) | 0;
			rgba[o + 3] = 255;
		}
	} else if (format === 'bgraPacked4444') {
		for (let i = 0; i < count; i++) {
			const v = raw[off + i * 2] | (raw[off + i * 2 + 1] << 8);
			const o = i * 4;
			rgba[o] = (((v >> 8) & 0x0f) * 17) | 0;
			rgba[o + 1] = (((v >> 4) & 0x0f) * 17) | 0;
			rgba[o + 2] = ((v & 0x0f) * 17) | 0;
			rgba[o + 3] = (((v >> 12) & 0x0f) * 17) | 0;
		}
	} else {
		// Flash BGRA byte order -> WebGL RGBA
		for (let i = 0; i < count; i++) {
			const s = off + i * 4;
			const o = i * 4;
			rgba[o] = raw[s + 2];
			rgba[o + 1] = raw[s + 1];
			rgba[o + 2] = raw[s];
			rgba[o + 3] = raw[s + 3];
		}
	}

	gl.bindTexture(bindTarget, glTexture);
	gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
	gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
	gl.texImage2D(texTarget, miplevel | 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
}

export class Texture extends TextureBase {
	static classInitializer: any = null;
	static axClass: typeof Texture;

	constructor() {
		super();
	}

	public uploadFromBitmapData(source: BitmapData, miplevel: number = 0): void {
		const mip = miplevel | 0;
		if (mip > 0) this._hasMipmaps = true;
		uploadBitmapToTarget(this._gl, this._gl.TEXTURE_2D, this._gl.TEXTURE_2D, this._glTexture, source, mip, this._width, this._height);
	}

	public uploadFromByteArray(data: ByteArray, byteArrayOffset: number, miplevel: number = 0): void {
		const mip = miplevel | 0;
		if (mip > 0) this._hasMipmaps = true;
		uploadByteArrayToTarget(
			this._gl, this._gl.TEXTURE_2D, this._gl.TEXTURE_2D, this._glTexture,
			data, byteArrayOffset, this._width, this._height, this._format, mip
		);
	}

	public uploadCompressedTextureFromByteArray(
		data: ByteArray,
		byteArrayOffset: number,
		async: boolean = false
	): void {
		if (!this._gl || !this._glTexture || !data) return;
		const gl = this._gl;
		const raw = data.getBytes();
		let p = byteArrayOffset | 0;

		if (raw[p] !== 0x41 || raw[p + 1] !== 0x54 || raw[p + 2] !== 0x46) {
			console.warn('[Texture] uploadCompressedTextureFromByteArray: invalid ATF header');
			return;
		}
		p += 3;
		let version = 0;
		if (raw[p + 3] === 0xff) {
			version = raw[p + 4];
			p += 9; // reserved(3) + 0xff + version + length(4)
		} else {
			p += 3; // length(3)
		}
		const tdata = raw[p++];
		const fmt = tdata & 0x7f;
		const logW = raw[p++];
		const logH = raw[p++];
		const count = raw[p++];
		const w0 = 1 << logW;
		const h0 = 1 << logH;
		const s3tc = gl.getExtension('WEBGL_compressed_texture_s3tc');

		gl.bindTexture(gl.TEXTURE_2D, this._glTexture);

		for (let mip = 0; mip < count; mip++) {
			const mw = Math.max(1, w0 >> mip);
			const mh = Math.max(1, h0 >> mip);
			if (fmt === 3 || fmt === 5) {
				// Raw compressed ATF: DXT, PVRTC, ETC1, (ETC2 in v2+)
				const numSub = version >= 2 ? 4 : 3;
				for (let s = 0; s < numSub; s++) {
					const len = version === 0
						? ((raw[p] << 16) | (raw[p + 1] << 8) | raw[p + 2])
						: (((raw[p] << 24) | (raw[p + 1] << 16) | (raw[p + 2] << 8) | raw[p + 3]) >>> 0);
					p += version === 0 ? 3 : 4;
					if (s === 0 && len > 0 && s3tc) {
						const glFmt = fmt === 5 ? s3tc.COMPRESSED_RGBA_S3TC_DXT5_EXT : s3tc.COMPRESSED_RGB_S3TC_DXT1_EXT;
						gl.compressedTexImage2D(gl.TEXTURE_2D, mip, glFmt, mw, mh, 0, raw.subarray(p, p + len));
						if (mip > 0) this._hasMipmaps = true;
					}
					p += len;
				}
			} else {
				// Non-raw ATF (JPEG-XR etc.) not decoded yet
				console.warn('[Texture] Unsupported ATF format:', fmt);
				break;
			}
		}

		if (async) {
			setTimeout(() => {
				this.dispatchEvent(this.sec.system.getClass(Multiname.FromFQNString('flash.events.Event', NamespaceType.Public)).axConstruct([Event.TEXTURE_READY]) as any);
			}, 0);
		}
	}

	public uploadFromBitmapDataAsync(source: BitmapData, miplevel: number = 0): void {
		this.uploadFromBitmapData(source, miplevel);
		setTimeout(() => {
			this.dispatchEvent(this.sec.system.getClass(Multiname.FromFQNString('flash.events.Event', NamespaceType.Public)).axConstruct([Event.TEXTURE_READY]) as any);
		}, 0);
	}

	public uploadFromByteArrayAsync(data: ByteArray, byteArrayOffset: number, miplevel: number = 0): void {
		this.uploadFromByteArray(data, byteArrayOffset, miplevel);
		setTimeout(() => {
			this.dispatchEvent(this.sec.system.getClass(Multiname.FromFQNString('flash.events.Event', NamespaceType.Public)).axConstruct([Event.TEXTURE_READY]) as any);
		}, 0);
	}
}
