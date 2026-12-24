import { ASObject } from '@awayfl/avm2';

export class Context3DBlendFactor extends ASObject {
	static classInitializer: any = null;
	static axClass: typeof Context3DBlendFactor;

	static ONE: string = 'one';
	static ZERO: string = 'zero';
	static SOURCE_ALPHA: string = 'sourceAlpha';
	static SOURCE_COLOR: string = 'sourceColor';
	static ONE_MINUS_SOURCE_ALPHA: string = 'oneMinusSourceAlpha';
	static ONE_MINUS_SOURCE_COLOR: string = 'oneMinusSourceColor';
	static DESTINATION_ALPHA: string = 'destinationAlpha';
	static DESTINATION_COLOR: string = 'destinationColor';
	static ONE_MINUS_DESTINATION_ALPHA: string = 'oneMinusDestinationAlpha';
	static ONE_MINUS_DESTINATION_COLOR: string = 'oneMinusDestinationColor';
}
