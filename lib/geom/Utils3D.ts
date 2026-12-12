import { release, notImplemented } from '@awayfl/swf-loader';
import { Float64Vector } from '@awayfl/avm2';
import { Vector3D } from './Vector3D';
import { Matrix3D } from './Matrix3D';
import { ASObject } from '@awayfl/avm2';
export class Utils3D extends ASObject {

	// Called whenever the class is initialized.
	static classInitializer: any = null;

	// List of static symbols to link.
	static classSymbols: string [] = null; // [];

	// List of instance symbols to link.
	static instanceSymbols: string [] = null; // [];

	constructor () {
		super();
	}

	// AS -> JS Bindings
	static projectVector(m: Matrix3D, v: Vector3D): Vector3D {
		const projected: Vector3D = m.transformVector(v);
		const raw: Float32Array = projected.adaptee._rawData;
		const w: number = raw[3];

		raw[0] /= w;
		raw[1] /= w;
		raw[2] /= w;

		return projected;
	}

	static projectVectors(m: Matrix3D, verts: Float64Vector, projectedVerts: Float64Vector, uvts: Float64Vector): void {
		const raw: Float32Array = m.adaptee._rawData;
		const len: number = verts.length;

		// grow the output vectors to fit every vertex
		if (uvts.length < len)
			uvts.length = len;

		if (projectedVerts.length < len / 3 * 2)
			projectedVerts.length = len / 3 * 2;

		for (let i = 0, j = 0; i + 2 < len; i += 3, j += 2) {
			const x: number = verts.axGetNumericProperty(i);
			const y: number = verts.axGetNumericProperty(i + 1);
			const z: number = verts.axGetNumericProperty(i + 2);
			const w: number = x * raw[3] + y * raw[7] + z * raw[11] + raw[15];

			projectedVerts.axSetNumericProperty(j, (x * raw[0] + y * raw[4] + z * raw[8] + raw[12]) / w);
			projectedVerts.axSetNumericProperty(j + 1, (x * raw[1] + y * raw[5] + z * raw[9] + raw[13]) / w);
			uvts.axSetNumericProperty(i + 2, 1 / w);
		}
	}

	static pointTowards(percent: number, mat: Matrix3D, pos: Vector3D,
		at: Vector3D = null, up: Vector3D = null): Matrix3D {
		percent = +percent;
		release || notImplemented('public flash.geom.Utils3D::static pointTowards'); return;
	}
}