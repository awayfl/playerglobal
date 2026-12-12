import { Vector3D } from './Vector3D';
import { ASObject } from '@awayfl/avm2';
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
		const result: Float64Vector = new this.sec.Float64Vector();
		this.copyRawDataTo(result, 0, false);
		return result;
	}

	public set rawData(v: Float64Vector) {
		this.copyRawDataFrom(v, 0, false);
	}

	public get position(): Vector3D {
		return new (<SecurityDomain> this.sec).flash.geom.Vector3D(this._adaptee.position);
	}

	public set position(pos: Vector3D) {
		this.copyColumnFrom(3, pos);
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
		//this._adaptee.recompose()
		orientationStyle = axCoerceString(orientationStyle);
		release || notImplemented('public flash.geom.Matrix3D::recompose'); return;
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

		for (let i = 0; i < vin.length - 2; i += 3) {
			const x = vin.axGetNumericProperty(i),
				y = vin.axGetNumericProperty(i + 1),
				z = vin.axGetNumericProperty(i + 2);
			vout.push(m11 * x + m12 * y + m13 * z + m14);
			vout.push(m21 * x + m22 * y + m23 * z + m24);
			vout.push(m31 * x + m32 * y + m33 * z + m34);
		}
	}

	public transpose(): void {
		this._adaptee.transpose();
	}

	public pointAt(pos: Vector3D, at: Vector3D = null, up: Vector3D = null): void {
		const m: Float32Array = this._adaptee._rawData;

		let ax: number = 0, ay: number = 0, az: number = -1;
		if (at) {
			ax = at.x;
			ay = at.y;
			az = at.z;
		}

		let ux: number = 0, uy: number = -1, uz: number = 0;
		if (up) {
			ux = up.x;
			uy = up.y;
			uz = up.z;
		}

		// local frame: at, up made orthogonal to at, and side = up x at
		let len: number = Math.sqrt(ax * ax + ay * ay + az * az);
		ax /= len;
		ay /= len;
		az /= len;

		let dot: number = ux * ax + uy * ay + uz * az;
		let lux: number = ux - dot * ax, luy: number = uy - dot * ay, luz: number = uz - dot * az;
		len = Math.sqrt(lux * lux + luy * luy + luz * luz);
		lux /= len;
		luy /= len;
		luz /= len;

		const lsx: number = luy * az - luz * ay, lsy: number = luz * ax - lux * az, lsz: number = lux * ay - luy * ax;

		// world frame: forward towards pos, up made orthogonal to forward, and side = up x forward
		let fx: number = pos.x - m[12], fy: number = pos.y - m[13], fz: number = pos.z - m[14];
		len = Math.sqrt(fx * fx + fy * fy + fz * fz);
		fx /= len;
		fy /= len;
		fz /= len;

		dot = ux * fx + uy * fy + uz * fz;
		let wux: number = ux - dot * fx, wuy: number = uy - dot * fy, wuz: number = uz - dot * fz;
		len = Math.sqrt(wux * wux + wuy * wuy + wuz * wuz);
		wux /= len;
		wuy /= len;
		wuz /= len;

		const wsx: number = wuy * fz - wuz * fy, wsy: number = wuz * fx - wux * fz, wsz: number = wux * fy - wuy * fx;

		// rotate each axis from the local frame to the world frame, keeping its scale
		const ls: number[] = [lsx, lsy, lsz], lu: number[] = [lux, luy, luz], la: number[] = [ax, ay, az];
		for (let i = 0; i < 3; i++) {
			const o: number = i * 4;
			const scale: number = Math.sqrt(m[o] * m[o] + m[o + 1] * m[o + 1] + m[o + 2] * m[o + 2]);

			m[o] = (wsx * ls[i] + wux * lu[i] + fx * la[i]) * scale;
			m[o + 1] = (wsy * ls[i] + wuy * lu[i] + fy * la[i]) * scale;
			m[o + 2] = (wsz * ls[i] + wuz * lu[i] + fz * la[i]) * scale;
		}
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