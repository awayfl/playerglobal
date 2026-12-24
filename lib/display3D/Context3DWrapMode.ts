import { ASObject } from '@awayfl/avm2';

export class Context3DWrapMode extends ASObject {
	static classInitializer: any = null;
	static axClass: typeof Context3DWrapMode;

	static CLAMP: string = 'clamp';
	static REPEAT: string = 'repeat';
	static CLAMP_U_REPEAT_V: string = 'clamp_u_repeat_v';
	static REPEAT_U_CLAMP_V: string = 'repeat_u_clamp_v';
}
