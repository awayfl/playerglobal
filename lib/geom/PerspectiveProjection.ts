import { ASObject } from '@awayfl/avm2';
import { Matrix3D as AwayMatrix3D } from '@awayjs/core';
import { Point } from './Point';
import { Matrix3D } from './Matrix3D';
import { SecurityDomain } from '../SecurityDomain';

export class PerspectiveProjection extends ASObject {
	static classInitializer: any = null;

	public _fieldOfView: number;
	public _centerX: number;
	public _centerY: number;

	// width used for focalLength (stage width once set on a display object)
	public _width: number;

	constructor(fieldOfView: number = 55, centerX: number = 250, centerY: number = 250, width: number = 500) {
		super();

		this._fieldOfView = fieldOfView;
		this._centerX = centerX;
		this._centerY = centerY;
		this._width = width;
	}

	public get fieldOfView(): number {
		return this._fieldOfView;
	}

	public set fieldOfView(value: number) {
		this._fieldOfView = +value;
	}

	public get focalLength(): number {
		return this._width / 2 / Math.tan(this._fieldOfView * Math.PI / 360);
	}

	public set focalLength(value: number) {
		this._fieldOfView = Math.atan(this._width / 2 / value) * 360 / Math.PI;
	}

	public get projectionCenter(): Point {
		return new (<SecurityDomain> this.sec).flash.geom.Point(this._centerX, this._centerY);
	}

	public set projectionCenter(value: Point) {
		this._centerX = value.x;
		this._centerY = value.y;
	}

	public toMatrix3D(): Matrix3D {
		const f: number = this.focalLength;
		return new (<SecurityDomain> this.sec).flash.geom.Matrix3D(
			new AwayMatrix3D(new Float32Array([f, 0, 0, 0, 0, f, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0])));
	}
}
