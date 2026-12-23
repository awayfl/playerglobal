import { ASObject } from '@awayfl/avm2';

export class Context3DTextureFilter extends ASObject {
	static classInitializer: any = null;
	static axClass: typeof Context3DTextureFilter;

	static NEAREST: string = 'nearest';
	static LINEAR: string = 'linear';
	static ANISOTROPIC2X: string = 'anisotropic2x';
	static ANISOTROPIC4X: string = 'anisotropic4x';
	static ANISOTROPIC8X: string = 'anisotropic8x';
	static ANISOTROPIC16X: string = 'anisotropic16x';
}
