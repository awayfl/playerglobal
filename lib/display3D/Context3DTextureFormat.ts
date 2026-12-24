import { ASObject } from '@awayfl/avm2';

export class Context3DTextureFormat extends ASObject {
	static classInitializer: any = null;
	static axClass: typeof Context3DTextureFormat;

	static BGRA: string = 'bgra';
	static RGBA_HALF_FLOAT: string = 'rgbaHalfFloat';
	static COMPRESSED: string = 'compressed';
	static COMPRESSED_ALPHA: string = 'compressedAlpha';
	static BGR_PACKED: string = 'bgrPacked565';
	static BGRA_PACKED: string = 'bgraPacked4444';
}
