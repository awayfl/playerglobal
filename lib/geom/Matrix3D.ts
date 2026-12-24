import { Vector3D } from './Vector3D';
import { ASObject, Errors } from '@awayfl/avm2';
import { notImplemented, release, somewhatImplemented } from '@awayfl/swf-loader';
import { axCoerceString } from '@awayjs/graphics';
import { Matrix3D as AwayMatrix3D } from '@awayjs/core';
import { Float64Vector, GenericVector } from '@awayfl/avm2';
import { SecurityDomain } from '../SecurityDomain';

/*
  * _matrix stores data by columns
  *  | 0  4  8  12 |
  *  | 1  5  9  13 |
  *  | 2  6 10  14 |
  *  | 3  7 11  15 |
  */

const ORIENTATION_STYLE_ERROR = {
	code: 2187,
	message: 'Invalid orientation style %1.  Value must be one of \'Orientation3D.EULER_ANGLES\', '
		+ '\'Orientation3D.AXIS_ANGLE\', or \'Orientation3D.QUATERNION\'.',
};

const transposeTransform = new Uint32Array([
	0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15
]);

export class Matrix3D extends ASObject {
	private _adaptee: AwayMatrix3D;

	static classInitializer = null;

	static axClass: typeof Matrix3D;

	public get adaptee(): AwayMatrix3D {
		return this._adaptee;
	}

	constructor (v: Float64Vector | AwayMatrix3D = null) {
		super();

		if (v instanceof AwayMatrix3D) {
			this._adaptee = v;
		} else {
			this._adaptee = new AwayMatrix3D();

			if (v && v.length >= 16) {
				this.copyRawDataFrom(v, 0, false);
			} else {
				this.identity();
			}
		}
	}

	static interpolate(thisMat: Matrix3D, toMat: Matrix3D, percent: number): Matrix3D {
		percent = +percent;
		release || notImplemented('public flash.geom.Matrix3D::static interpolate'); return;
	}

	public get rawData(): Float64Vector {
		const result: Float64Vector = new this.sec.Float64Vector(16);
		result._view().set(this._adaptee._rawData);
		return result;
	}

	public set rawData(v: Float64Vector) {
		this.copyRawDataFrom(v, 0, false);
	}

	public get position(): Vector3D {
		// a copy with w = 0, as in Flash
		const p = this._adaptee.position;
		return new (<SecurityDomain> this.sec).flash.geom.Vector3D(p.x, p.y, p.z);
	}

	public set position(pos: Vector3D) {
		// Flash keeps rawData[15], ignoring pos.w
		this._adaptee.setPosition(pos.x, pos.y, pos.z);
	}

	public get determinant(): number {
		return this._adaptee.determinant;
	}

	public clone(): Matrix3D {
		return new (<SecurityDomain> this.sec).flash.geom.Matrix3D(this._adaptee.clone());
	}

	public copyToMatrix3D(dest: Matrix3D): void {
		this._adaptee.copyTo(dest.adaptee);
	}

	public append(lhs: Matrix3D): void {
		this._adaptee.append(lhs.adaptee);
	}

	public prepend(rhs: Matrix3D): void {
		this._adaptee.prepend(rhs.adaptee);
	}

	public invert(): boolean {
		return this._adaptee.invert();
	}

	public identity(): void {
		this._adaptee.identity();
	}

	public decompose(orientationStyle: string = 'eulerAngles'): GenericVector {
		const array = this._adaptee.decompose(axCoerceString(orientationStyle));

		const v = new (<SecurityDomain> this.sec).ObjectVector(3, true);

		for (let i = 0; i < 3; i++)
			v.axSetNumericProperty(i, new (<SecurityDomain> this.sec).flash.geom.Vector3D(array[i]));

		return v;
	}

	public recompose(components: Float64Vector, orientationStyle: string = 'eulerAngles'): boolean {
		if (!components)
			this.sec.throwError('TypeError', Errors.NullPointerError, 'components');
		if (orientationStyle == null)
			this.sec.throwError('TypeError', Errors.NullPointerError, 'orientationStyle');
		orientationStyle = axCoerceString(orientationStyle);
		if (orientationStyle != 'eulerAngles' && orientationStyle != 'axisAngle' && orientationStyle != 'quaternion')
			this.sec.throwError('Error', ORIENTATION_STYLE_ERROR, orientationStyle);
		if (!components || components.length < 3) return false;
		const c: any = components;
		const t: any = c.axGetNumericProperty(0), r: any = c.axGetNumericProperty(1), sc: any = c.axGetNumericProperty(2);
		const a = this._adaptee;
		a.identity();
		if (sc) a.appendScale(sc.x, sc.y, sc.z);
		if (r) {
			if (orientationStyle == 'quaternion') {
				let x = r.x, y = r.y, z = r.z, w = r.w;
				const n = Math.sqrt(x * x + y * y + z * z + w * w);
				if (Math.abs(n - 1) >= 1e-5)
					this.sec.throwError('ArgumentError', Errors.InvalidParamError);
				x /= n; y /= n; z /= n; w /= n;
				const m = a._rawData;
				const sx = sc ? sc.x : 1, sy = sc ? sc.y : 1, sz = sc ? sc.z : 1;
				const rot = [1 - 2 * (y * y + z * z), 2 * (x * y + w * z), 2 * (x * z - w * y),
					2 * (x * y - w * z), 1 - 2 * (x * x + z * z), 2 * (y * z + w * x),
					2 * (x * z + w * y), 2 * (y * z - w * x), 1 - 2 * (x * x + y * y)];
				// column-major: column j scaled by scale[j]
				m[0] = rot[0] * sx; m[1] = rot[1] * sx; m[2] = rot[2] * sx;
				m[4] = rot[3] * sy; m[5] = rot[4] * sy; m[6] = rot[5] * sy;
				m[8] = rot[6] * sz; m[9] = rot[7] * sz; m[10] = rot[8] * sz;
			} else if (orientationStyle == 'axisAngle') {
				a.appendRotation(r.w * 180 / Math.PI, r as any);
			} else {
				a.appendRotation(r.x * 180 / Math.PI, { x: 1, y: 0, z: 0 } as any);
				a.appendRotation(r.y * 180 / Math.PI, { x: 0, y: 1, z: 0 } as any);
				a.appendRotation(r.z * 180 / Math.PI, { x: 0, y: 0, z: 1 } as any);
			}
		}
		if (t) {
			const m = a._rawData;
			m[12] = t.x; m[13] = t.y; m[14] = t.z;
		}
		return true;
	}

	public appendTranslation(x: number, y: number, z: number): void {
		this._adaptee.appendTranslation(+x, +y, +z);
	}

	public appendRotation(degrees: number, axis: Vector3D, pivotPoint: Vector3D = null): void {
		release || somewhatImplemented('public flash.geom.Matrix3D::appendRotation');

		this._adaptee.appendRotation(+degrees, axis.adaptee);
	}

	public appendScale(xScale: number, yScale: number, zScale: number): void {
		this._adaptee.appendScale(+xScale, +yScale, +zScale);
	}

	public prependTranslation(x: number, y: number, z: number): void {
		this._adaptee.prependTranslation(+x, +y, +z);
	}

	public prependRotation(degrees: number, axis: Vector3D, pivotPoint: Vector3D = null): void {
		release || somewhatImplemented('public flash.geom.Matrix3D::prependRotation');

		this._adaptee.prependRotation(+degrees, axis.adaptee);
	}

	public prependScale(xScale: number, yScale: number, zScale: number): void {
		this._adaptee.prependScale(+xScale, +yScale, +zScale);
	}

	public transformVector(v: Vector3D): Vector3D {
		return new (<SecurityDomain> this.sec).flash.geom.Vector3D(this._adaptee.transformVector(v.adaptee, null, true));
	}

	public deltaTransformVector(v: Vector3D): Vector3D {
		return new (<SecurityDomain> this.sec).flash.geom.Vector3D(this._adaptee.deltaTransformVector(v.adaptee));
	}

	public transformVectors(vin: Float64Vector, vout: Float64Vector): void {
		const m: Float32Array = this._adaptee._rawData;
		const m11 = m[0], m12 = m[4], m13 = m[8 ], m14 = m[12],
			m21 = m[1], m22 = m[5], m23 = m[9 ], m24 = m[13],
			m31 = m[2], m32 = m[6], m33 = m[10], m34 = m[14];

		const len = vin.length - 2;
		for (let i = 0; i < len; i += 3) {
			const x = vin.axGetNumericProperty(i),
				y = vin.axGetNumericProperty(i + 1),
				z = vin.axGetNumericProperty(i + 2);
			vout.axSetNumericProperty(i, m11 * x + m12 * y + m13 * z + m14);
			vout.axSetNumericProperty(i + 1, m21 * x + m22 * y + m23 * z + m24);
			vout.axSetNumericProperty(i + 2, m31 * x + m32 * y + m33 * z + m34);
		}
	}

	public transpose(): void {
		this._adaptee.transpose();
	}

	public pointAt(pos: Vector3D, at: Vector3D = null, up: Vector3D = null): void {
		this._adaptee.pointAt(pos.adaptee, at ? at.adaptee : null, up ? up.adaptee : null);
	}

	public interpolateTo(toMat: Matrix3D, percent: number): void {
		percent = +percent;
		release || notImplemented('public flash.geom.Matrix3D::interpolateTo'); return;
	}

	public copyFrom(sourceMatrix3D: Matrix3D): void {
		this._adaptee.copyFrom(sourceMatrix3D.adaptee);
	}

	public copyRawDataTo(vector: Float64Vector, index: number /*uint*/ = 0, transpose: boolean = false): void {
		index = index >>> 0; transpose = !!transpose;
		const m: Float32Array = this._adaptee._rawData;
		if (transpose) {
			for (let i = 0, j = index | 0; i < 16; i++, j++) {
				vector.axSetNumericProperty(j, m[transposeTransform[i]]);
			}
		} else {
			for (let i = 0, j = index | 0; i < 16; i++, j++) {
				vector.axSetNumericProperty(j, m[i]);
			}
		}
	}

	public copyRawDataFrom(vector: Float64Vector, index: number /*uint*/ = 0, transpose: boolean = false): void {
		index = index >>> 0; transpose = !!transpose;
		const m = this._adaptee._rawData;
		if (transpose) {
			for (let i = 0, j = index | 0; i < 16; i++, j++) {
				m[transposeTransform[i]] = vector.axGetNumericProperty(j) || 0; // removing NaN
			}
		} else {
			for (let i = 0, j = index | 0; i < 16; i++, j++) {
				m[i] = vector.axGetNumericProperty(j) || 0; // removing NaN
			}
		}
	}

	public copyRowTo(row: number /*uint*/, vector3D: Vector3D): void {
		this._adaptee.copyRowTo(row >>> 0, vector3D.adaptee);
	}

	public copyColumnTo(column: number /*uint*/, vector3D: Vector3D): void {
		this._adaptee.copyColumnTo(column >>> 0, vector3D.adaptee);
	}

	public copyRowFrom(row: number /*uint*/, vector3D: Vector3D): void {
		this._adaptee.copyRowFrom(row >>> 0, vector3D.adaptee);
	}

	public copyColumnFrom(column: number /*uint*/, vector3D: Vector3D): void {
		this._adaptee.copyColumnFrom(column >>> 0, vector3D.adaptee);
	}
}