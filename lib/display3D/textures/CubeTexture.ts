import { ByteArray, Multiname, NamespaceType } from '@awayfl/avm2';
import { BitmapData } from '../../display/BitmapData';
import { Event } from '../../events/Event';
import { TextureBase } from './TextureBase';
import { uploadBitmapToTarget, uploadByteArrayToTarget } from './Texture';

export class CubeTexture extends TextureBase {
	static classInitializer: any = null;
	static axClass: typeof CubeTexture;

	constructor() {
		super();
	}

	public uploadFromBitmapData(source: BitmapData, side: number, miplevel: number = 0): void {
		const mip = miplevel | 0;
		if (mip > 0) this._hasMipmaps = true;
		uploadBitmapToTarget(
			this._gl,
			this._gl.TEXTURE_CUBE_MAP,
			this._gl.TEXTURE_CUBE_MAP_POSITIVE_X + (side | 0),
			this._glTexture,
			source,
			mip,
			this._width,
			this._height
		);
	}

	public uploadFromByteArray(
		data: ByteArray,
		byteArrayOffset: number,
		side: number,
		miplevel: number = 0
	): void {
		const mip = miplevel | 0;
		if (mip > 0) this._hasMipmaps = true;
		uploadByteArrayToTarget(
			this._gl,
			this._gl.TEXTURE_CUBE_MAP,
			this._gl.TEXTURE_CUBE_MAP_POSITIVE_X + (side | 0),
			this._glTexture,
			data,
			byteArrayOffset,
			this._width,
			this._height,
			this._format,
			mip
		);
	}

	public uploadCompressedTextureFromByteArray(
		_data: ByteArray,
		_byteArrayOffset: number,
		async: boolean = false
	): void {
		console.warn('[CubeTexture] uploadCompressedTextureFromByteArray not implemented');
		if (async) {
			setTimeout(() => {
				this.dispatchEvent(this.sec.system.getClass(Multiname.FromFQNString('flash.events.Event', NamespaceType.Public)).axConstruct([Event.TEXTURE_READY]) as any);
			}, 0);
		}
	}
}
