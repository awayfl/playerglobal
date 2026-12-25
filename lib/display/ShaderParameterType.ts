import { ASObject } from '@awayfl/avm2';

export class ShaderParameterType extends ASObject {
	public static classInitializer: any = null;
	public static classSymbols: string[] = null;
	public static instanceSymbols: string[] = null;

	public static FLOAT: string = 'float';
	public static FLOAT2: string = 'float2';
	public static FLOAT3: string = 'float3';
	public static FLOAT4: string = 'float4';
	public static INT: string = 'int';
	public static INT2: string = 'int2';
	public static INT3: string = 'int3';
	public static INT4: string = 'int4';
	public static BOOL: string = 'bool';
	public static BOOL2: string = 'bool2';
	public static BOOL3: string = 'bool3';
	public static BOOL4: string = 'bool4';
	public static MATRIX2X2: string = 'matrix2x2';
	public static MATRIX3X3: string = 'matrix3x3';
	public static MATRIX4X4: string = 'matrix4x4';
}
