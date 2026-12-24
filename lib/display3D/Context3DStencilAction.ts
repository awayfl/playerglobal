import { ASObject } from '@awayfl/avm2';

export class Context3DStencilAction extends ASObject {
	static classInitializer: any = null;
	static axClass: typeof Context3DStencilAction;

	static KEEP: string = 'keep';
	static ZERO: string = 'zero';
	static INCREMENT_SATURATE: string = 'incrementSaturate';
	static DECREMENT_SATURATE: string = 'decrementSaturate';
	static INVERT: string = 'invert';
	static INCREMENT_WRAP: string = 'incrementWrap';
	static DECREMENT_WRAP: string = 'decrementWrap';
	static SET: string = 'set';
}
