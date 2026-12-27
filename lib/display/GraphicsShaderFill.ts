import { ASObject } from '@awayfl/avm2';
import { IGraphicsData, IGraphicsFill } from './IGraphicsData';
import { Shader } from './Shader';
import { Matrix } from '../geom/Matrix';

export class GraphicsShaderFill extends ASObject implements IGraphicsFill, IGraphicsData {
	public static classInitializer: any = null;
	public static instanceSymbols: string[] = ['shader!', 'matrix!'];

	public shader: Shader;
	public matrix: Matrix;

	constructor(shader: Shader = null, matrix: Matrix = null) {
		super();
		this.shader = shader;
		this.matrix = matrix;
	}
}
