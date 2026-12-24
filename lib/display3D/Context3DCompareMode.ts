import { ASObject } from '@awayfl/avm2';

export class Context3DCompareMode extends ASObject {
	static classInitializer: any = null;
	static axClass: typeof Context3DCompareMode;

	static ALWAYS: string = 'always';
	static NEVER: string = 'never';
	static LESS: string = 'less';
	static LESS_EQUAL: string = 'lessEqual';
	static EQUAL: string = 'equal';
	static GREATER_EQUAL: string = 'greaterEqual';
	static GREATER: string = 'greater';
	static NOT_EQUAL: string = 'notEqual';
}
