import { ASObject } from '@awayfl/avm2';

export class Context3DClearMask extends ASObject {
	static classInitializer: any = null;
	static axClass: typeof Context3DClearMask;

	static COLOR: number = 1;
	static DEPTH: number = 2;
	static STENCIL: number = 4;
	static ALL: number = 7;
}
