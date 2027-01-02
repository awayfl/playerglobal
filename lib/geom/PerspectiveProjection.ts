import { ASObject } from '@awayfl/avm2';
import { Matrix3D as AwayMatrix3D } from '@awayjs/core';
import { Point } from './Point';
import { Matrix3D } from './Matrix3D';
import { SecurityDomain } from '../SecurityDomain';

// projection values, shared by every wrapper of one display object
export class PerspectiveProjectionData {
	constructor(
		public fieldOfView: number = 55,
		public centerX: number = 250,
		public centerY: number = 250,
		// width used for focalLength (stage width once set on a display object)
		public width: number = 500) {
	}

	public set(fieldOfView: number, centerX: number, centerY: number, width: number) {
		this.fieldOfView = fieldOfView;
		this.centerX = centerX;
		this.centerY = centerY;
		this.width = width;
	}
}

export class PerspectiveProjection extends ASObject {
	static classInitializer: any = null;

	public _data: PerspectiveProjectionData;

	constructor(data: PerspectiveProjectionData = null) {
		super();

		this._data = data instanceof PerspectiveProjectionData ? data : new PerspectiveProjectionData();
	}

	public get fieldOfView(): number {
		return this._data.fieldOfView;
	}

	public set fieldOfView(value: number) {
		this._data.fieldOfView = +value;
	}

	public get focalLength(): number {
		return this._data.width / 2 / Math.tan(this._data.fieldOfView * Math.PI / 360);
	}

	public set focalLength(value: number) {
		this._data.fieldOfView = Math.atan(this._data.width / 2 / value) * 360 / Math.PI;
	}

	public get projectionCenter(): Point {
		return new (<SecurityDomain> this.sec).flash.geom.Point(this._data.centerX, this._data.centerY);
	}

	public set projectionCenter(value: Point) {
		this._data.centerX = value.x;
		this._data.centerY = value.y;
	}

	public toMatrix3D(): Matrix3D {
		const f: number = this.focalLength;
		return new (<SecurityDomain> this.sec).flash.geom.Matrix3D(
			new AwayMatrix3D(new Float32Array([f, 0, 0, 0, 0, f, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0])));
	}
}
