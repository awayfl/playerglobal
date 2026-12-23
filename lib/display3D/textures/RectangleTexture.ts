import { ByteArray, Multiname, NamespaceType } from '@awayfl/avm2';
import { BitmapData } from '../../display/BitmapData';
import { Event } from '../../events/Event';
import { TextureBase } from './TextureBase';
import { uploadBitmapToTarget, uploadByteArrayToTarget } from './Texture';

export class RectangleTexture extends TextureBase {
	static classInitializer: any = null;
	static axClass: typeof RectangleTexture;

	constructor() {
		super();
	}

	public uploadFromBitmapData(source: BitmapData): void {
		uploadBitmapToTarget(this._gl, this._gl.TEXTURE_2D, this._gl.TEXTURE_2D, this._glTexture, source, 0, this._width, this._height);
	}

	public uploadFromByteArray(data: ByteArray, byteArrayOffset: number): void {
		uploadByteArrayToTarget(
			this._gl, this._gl.TEXTURE_2D, this._gl.TEXTURE_2D, this._glTexture,
			data, byteArrayOffset, this._width, this._height, this._format, 0
		);
	}

	public uploadFromBitmapDataAsync(source: BitmapData): void {
		this.uploadFromBitmapData(source);
		setTimeout(() => {
			this.dispatchEvent(this.sec.system.getClass(Multiname.FromFQNString('flash.events.Event', NamespaceType.Public)).axConstruct([Event.TEXTURE_READY]) as any);
		}, 0);
	}

	public uploadFromByteArrayAsync(data: ByteArray, byteArrayOffset: number): void {
		this.uploadFromByteArray(data, byteArrayOffset);
		setTimeout(() => {
			this.dispatchEvent(this.sec.system.getClass(Multiname.FromFQNString('flash.events.Event', NamespaceType.Public)).axConstruct([Event.TEXTURE_READY]) as any);
		}, 0);
	}
}
