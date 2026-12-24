import { ASObject } from '@awayfl/avm2';

export class Context3DProfile extends ASObject {
	static classInitializer: any = null;
	static axClass: typeof Context3DProfile;

	static BASELINE: string = 'baseline';
	static BASELINE_CONSTRAINED: string = 'baselineConstrained';
	static BASELINE_EXTENDED: string = 'baselineExtended';
	static STANDARD: string = 'standard';
	static STANDARD_CONSTRAINED: string = 'standardConstrained';
	static STANDARD_EXTENDED: string = 'standardExtended';
	static ENHANCED: string = 'enhanced';
}
