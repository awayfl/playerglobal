import { Debug, IAssetAdapter, Point as APoint } from '@awayjs/core';
import { StageManager, BitmapImage2D } from '@awayjs/stage';
import { Rectangle } from '../geom/Rectangle';
import { Point } from '../geom/Point';
import { Matrix } from '../geom/Matrix';
import { ColorTransform } from '../geom/ColorTransform';
import { BitmapFilter } from '../filters/BitmapFilter';
import { ShaderFilter, ShaderFilterSnapshot } from '../filters/ShaderFilter';
import { IBitmapDrawable } from './IBitmapDrawable';
import { SceneImage2D } from '@awayjs/scene';

import { IBitmapDataOwner } from './IBitmapDataOwner';
import { ASObject, ByteArray, Uint32Vector, GenericVector, ASArray } from '@awayfl/avm2';
import { SecurityDomain } from '../SecurityDomain';

const ALER_TABLE: StringMap<boolean> = {};
const ALERT_ONCE = (id: string, message: string) => {
	if (ALER_TABLE[id]) return;
	console.warn(`${id}:`, message);
	ALER_TABLE[id] = true;
};

export class BitmapData extends ASObject implements IBitmapDrawable, IAssetAdapter {
	private _adaptee: SceneImage2D;
	private _owners: IBitmapDataOwner[] = [];

	// for AVM1:
	public compare(other: BitmapData): boolean {
		return true;
	}

	public get adaptee(): SceneImage2D {
		return this._adaptee;
	}

	public set adaptee(value: SceneImage2D) {
		this._adaptee = value;
	}

	static loadBitmap(id: string): BitmapData {
		// @todo
		Debug.throwPIR('playerglobals/display/BitmapData', 'loadBitmap', '');
		return null;
	}

	public setPixels(rect: Rectangle, inputByteArray: ByteArray): void {
		const count = (rect.width | 0) * (rect.height | 0);
		const argb = new Uint8ClampedArray(count * 4);

		// ByteArray holds 32-bit unmultiplied ARGB (readUnsignedInt order).
		for (let i = 0; i < count; i++) {
			const v = inputByteArray.readUnsignedInt() >>> 0;
			const o = i * 4;
			argb[o] = v >>> 24;
			argb[o + 1] = (v >>> 16) & 0xff;
			argb[o + 2] = (v >>> 8) & 0xff;
			argb[o + 3] = v & 0xff;
		}

		this.adaptee.setPixels(rect.adaptee, argb);
	}

	public getPixels(rect: Rectangle): ByteArray {
		// Adaptee returns unmultiplied ARGB bytes - wrap without channel reorder.
		const pixels = this.adaptee.getPixels(rect.adaptee);
		const buffer = pixels.buffer.slice(pixels.byteOffset, pixels.byteOffset + pixels.byteLength);
		const arr = new (<SecurityDomain> this.sec).flash.utils.ByteArray();
		// @ts-ignore
		arr.setArrayBuffer(buffer);
		return arr;
	}

	public copyPixelsToByteArray(rect: Rectangle, data: ByteArray): void {
		// @todo
		Debug.throwPIR('playerglobals/display/BitmapData', 'copyPixelsToByteArray', '');
	}

	public getVector(rect: Rectangle): Uint32Vector {
		// Adaptee returns unmultiplied ARGB bytes; pack as ARGB uint32s.
		const u8 = this.adaptee.getPixels(rect.adaptee);
		const vector = new this.sec.Uint32Vector(0, true);
		const count = (u8.length / 4) | 0;
		const u32 = new Uint32Array(count);

		for (let i = 0; i < count; i++) {
			const o = i * 4;
			u32[i] = ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) >>> 0;
		}

		// replace a buffer for avoid coping
		//@ts-ignore
		vector._buffer = u32;
		// remap size
		//@ts-ignore
		vector._length = u32.length;

		return vector;
	}

	public setVector(rect: Rectangle, inputVector: Uint32Vector): void {
		const count = (rect.width | 0) * (rect.height | 0);
		const argb = new Uint8ClampedArray(count * 4);
		const src = inputVector._view();

		for (let i = 0; i < count; i++) {
			const v = src[i] >>> 0;
			const o = i * 4;
			argb[o] = v >>> 24;
			argb[o + 1] = (v >>> 16) & 0xff;
			argb[o + 2] = (v >>> 8) & 0xff;
			argb[o + 3] = v & 0xff;
		}

		this.adaptee.setPixels(rect.adaptee, argb);
	}

	public histogram(hRect: Rectangle = null): GenericVector {
		// @todo
		Debug.throwPIR('playerglobals/display/BitmapData', 'histogram', '');
		return;
	}

	public encode(rect: Rectangle, compressor: ASObject, byteArray: ByteArray = null): ByteArray {
		// @todo
		Debug.throwPIR('playerglobals/display/BitmapData', 'encode', '');
		return;
	}

	public drawWithQuality(
		source: any,
		matrix: Matrix = null,
		colorTransform: ColorTransform = null,
		blendMode: string = null,
		clipRect: Rectangle = null,
		smoothing: boolean = false,
		quality: string = null
	): void {
		this._adaptee.draw(
			source.adaptee,
			matrix?.adaptee,
			colorTransform?.adaptee,
			blendMode,
			clipRect?.adaptee,
			smoothing
		);
	}

	constructor(width: number | SceneImage2D | BitmapImage2D,
		height?: number, transparent: boolean = true, fillColor: number = 0xffffffff) {
		super();

		if (typeof width === 'number') {

			if (!this._adaptee) {
				this._adaptee =	SceneImage2D.getImage(width, height, transparent, fillColor, false,
					StageManager.getInstance().getStageAt(0));
			}

		} else {
			this._adaptee = <any>width;
		}

		this._adaptee.adapter = this;
	}

	public get transparent(): boolean {
		return this._adaptee.transparent;
	}

	public set transparent(value: boolean) {
		this._adaptee.transparent = value;
	}

	public get width(): number {
		return this._adaptee.width;
	}

	public set width(value: number) {
		this._adaptee.width = value;
	}

	public get height(): number {
		return this._adaptee.height;
	}

	public set height(value: number) {
		this._adaptee.height = value;
	}

	public clone(): BitmapData {
		const clone: BitmapData = new (<SecurityDomain> this.sec).flash.display.BitmapData(
			this._adaptee.width,
			this._adaptee.height,
			this._adaptee.transparent,
			null
		);

		// refclone
		if (this._adaptee.copyTo) {
			this._adaptee.copyTo(clone._adaptee);
		} else {
			clone.copyPixels(this, this.rect, new (<SecurityDomain> this.sec).flash.geom.Point());
		}

		return clone;
	}

	public get rect(): Rectangle {
		return new (<SecurityDomain> this.sec).flash.geom.Rectangle(this._adaptee.rect.clone());
	}

	public getPixel(x: number, y: number): number {
		return this._adaptee.getPixel(x, y);
	}

	public getPixel32(x: number, y: number): number {
		return this._adaptee.getPixel32(x, y);
	}

	public setPixel(x: number, y: number, color: number): void {
		this._adaptee.setPixel(x, y, color);
	}

	public setPixel32(x: number, y: number, color: number): void {
		this._adaptee.setPixel32(x, y, color);
	}

	public applyFilter(
		sourceBitmap: BitmapData,
		sourceRect: Rectangle,
		destPoint: Point,
		filter: BitmapFilter
	): void {
		if ((<SecurityDomain> this.sec).flash.filters.ShaderFilter.axIsType(filter)) {
			(<ShaderFilter> filter)._applyToBitmapData(sourceBitmap, sourceRect, this, destPoint);
			return;
		}

		if (this._adaptee.applyFilter(
			sourceBitmap.adaptee,
			sourceRect.adaptee,
			destPoint.adaptee,
			filter.toAwayObject()
		)) {
			return;
		}

		Debug.throwPIR('playerglobals/display/BitmapData', 'applyFilter', filter.axClassName);

	}

	public colorTransform(rect: Rectangle, colorTransform: ColorTransform) {
		this._adaptee.colorTransform(rect.adaptee, colorTransform.adaptee);
	}

	public copyChannel(
		sourceBitmap: BitmapData,
		sourceRect: Rectangle,
		destPoint: Point,
		sourceChannel: number,
		destChannel: number
	) {
		this._adaptee.copyChannel(
			sourceBitmap.adaptee,
			sourceRect.adaptee,
			destPoint.adaptee,
			sourceChannel,
			destChannel
		);
	}

	public copyPixels(
		sourceBitmap: any,
		sourceRect: Rectangle,
		destPoint: Point,
		alphaBitmapData: BitmapData = null,
		alphaPoint: Point = null,
		mergeAlpha: boolean = false
	) {
		this._adaptee.copyPixels(
			sourceBitmap.adaptee,
			sourceRect.adaptee,
			destPoint.adaptee,
			alphaBitmapData ? alphaBitmapData.adaptee : null,
			alphaPoint ? alphaPoint.adaptee : null,
			mergeAlpha
		);
	}

	public dispose() {
		// already disposed or not setted
		if (!this._adaptee)
			return;

		//remove all owners
		this._owners = [];

		this._adaptee.dispose();
		this._adaptee = null;
	}

	public draw(
		source: any,
		matrix: Matrix,
		colorTransform: ColorTransform = null,
		blendMode: any = '',
		clipRect: Rectangle = null,
		smoothing: boolean = false
	) {
		const snaps: ShaderFilterSnapshot[] = source && source._shaderFilterSnapshots;
		if (snaps && snaps.length > 0) {
			const sec = this.sec as SecurityDomain;
			let curBmp: BitmapData = null;
			let ownsCur = false;
			// Fast path for Bitmap with no other filters: read its BitmapData directly.
			if (sec.flash.display.BitmapData.axIsType(source.bitmapData) && (!source.adaptee.filters || source.adaptee.filters.length === 0)) {
				curBmp = source.bitmapData;
			} else {
				const w = Math.max(1, Math.ceil(source.width || this.width));
				const h = Math.max(1, Math.ceil(source.height || this.height));
				curBmp = new sec.flash.display.BitmapData(w, h, true, 0);
				curBmp.adaptee.draw(source.adaptee);
				ownsCur = true;
			}
			let totalOffX = 0;
			let totalOffY = 0;
			for (let i = 0; i < snaps.length; i++) {
				const res = ShaderFilter.applySnapshot(sec, snaps[i], curBmp);
				if (ownsCur) curBmp.dispose();
				curBmp = res.bitmap;
				ownsCur = true;
				totalOffX += res.offsetX;
				totalOffY += res.offsetY;
			}
			let drawMat = matrix ? matrix.adaptee.clone() : null;
			if (totalOffX !== 0 || totalOffY !== 0) {
				if (drawMat) {
					drawMat.tx += drawMat.a * totalOffX + drawMat.c * totalOffY;
					drawMat.ty += drawMat.b * totalOffX + drawMat.d * totalOffY;
				} else {
					drawMat = new sec.flash.geom.Matrix(1, 0, 0, 1, totalOffX, totalOffY).adaptee;
				}
			}
			this._adaptee.draw(
				curBmp.adaptee,
				drawMat,
				colorTransform?.adaptee,
				blendMode,
				clipRect?.adaptee,
				smoothing
			);
			if (ownsCur) curBmp.dispose();
			return;
		}
		this._adaptee.draw(
			source.adaptee,
			matrix?.adaptee,
			colorTransform?.adaptee,
			blendMode,
			clipRect?.adaptee,
			smoothing
		);
	}

	public fillRect(rect: Rectangle, color: number) {
		// var colorArr = ColorUtils.float32ColorToARGB(color);
		// color = ColorUtils.ARGBtoFloat32(colorArr[0], colorArr[3], colorArr[2], colorArr[1]);
		this._adaptee.fillRect(rect.adaptee, color);
	}

	public floodFill(x: number, y: number, color: number) {
		ALERT_ONCE('floodFill:' + this._adaptee.id, 'Unsage implementation!');
		this._adaptee.floodFill(x, y, color);
	}

	public generateFilterRect(sourceRect: Rectangle, filter: BitmapFilter): Rectangle {
		const sec = <SecurityDomain> this.sec;
		const x = sourceRect ? sourceRect.x : 0;
		const y = sourceRect ? sourceRect.y : 0;
		const w = sourceRect ? sourceRect.width : 0;
		const h = sourceRect ? sourceRect.height : 0;
		if (filter && sec.flash.filters.ShaderFilter.axIsType(filter)) {
			const ext = (<ShaderFilter> filter)._getExtensions();
			return new sec.flash.geom.Rectangle(x - ext[0], y - ext[1], w + ext[0] + ext[2], h + ext[1] + ext[3]);
		}
		const anyF: any = filter;
		if (anyF && (typeof anyF.blurX === 'number' || typeof anyF.blurY === 'number')) {
			const bx = Math.ceil(Math.max(0, anyF.blurX || 0));
			const by = Math.ceil(Math.max(0, anyF.blurY || 0));
			return new sec.flash.geom.Rectangle(x - bx, y - by, w + bx * 2, h + by * 2);
		}
		return new sec.flash.geom.Rectangle(x, y, w, h);
	}

	public getColorBoundsRect(mask: number, color: number, findColor: boolean): Rectangle {
		Debug.throwPIR('playerglobals/display/BitmapData', 'getColorBoundsRect', '');
		return  new (<SecurityDomain> this.sec).flash.geom.Rectangle(
			this._adaptee.getColorBoundsRect(mask, color, findColor));
	}

	public hitTest(
		firstPoint: Point,
		firstAlphaThreshold: number,
		secondObject: any,
		secondBitmapPoint: Point,
		secondAlphaThreshold: number = 0
	): boolean {
		Debug.throwPIR('playerglobals/display/BitmapData', 'hitTest', '');
		return this._adaptee.hitTest(
			firstPoint.adaptee,
			firstAlphaThreshold,
			secondObject?.adaptee,
			secondBitmapPoint?.adaptee,
			secondAlphaThreshold
		);
	}

	public lock(): void {
		this._adaptee.lock();
	}

	public merge(
		sourceBitmap: BitmapData,
		sourceRect: Rectangle,
		destPoint: Point,
		redMult: number,
		greenMult: number,
		blueMult: number,
		alphaMult: number
	) {
		this._adaptee.merge(
			sourceBitmap.adaptee,
			sourceBitmap.rect.adaptee,
			destPoint.adaptee,
			redMult,
			greenMult,
			blueMult,
			alphaMult
		);
	}

	public noise(randomSeed: number, low: number, high: number, channelOptions: number, grayScale: boolean) {
		this._adaptee.noise(randomSeed, low, high, channelOptions, grayScale);
	}

	public paletteMap(
		sourceBitmap: BitmapData,
		sourceRect: Rectangle,
		destPoint: Point,
		redArray: any[],
		greenArray: any[],
		blueArray: any[],
		alphaArray: any[]
	) {
		Debug.throwPIR('playerglobals/display/BitmapData', 'paletteMap', '');
	}

	public perlinNoise(
		baseX: number,
		baseY: number,
		numOctaves: number,
		randomSeed: number,
		stitch: boolean,
		fractalNoise: boolean,
		channelOptions: number,
		grayScale: boolean,
		offsets: ASArray = null
	) {
		const map_offsets: Array<number> = offsets ? [] : null;

		if (offsets) {
			const value = offsets.value;
			const len = value.length;

			// this is VERY strange, some games use [1, 1] and then push Point to offsets, map to [x, y, x, y]
			for (let i = 0; i < len; i++) {
				if (typeof value[i] === 'number') {
					map_offsets.push(value[i]);
				} else if (typeof value[i].x === 'number') {
					map_offsets.push(value[i].x, value[i].y);
				}
			}
		}
		//@ts-ignore
		this._adaptee.perlinNoise(baseX, baseY, numOctaves, randomSeed, stitch, fractalNoise, channelOptions, grayScale, map_offsets);
		Debug.throwPIR('playerglobals/display/BitmapData', 'perlinNoise', 'Unsafe implementation, results not equal!');
	}

	public pixelDissolve(
		sourceBitmap: BitmapData,
		sourceRect: Rectangle,
		destPoint: Point,
		randomSeed: number,
		numberOfPixels: number,
		fillColor: number
	): number {
		Debug.throwPIR('playerglobals/display/BitmapData', 'pixelDissolve', '');
		return 0;
	}

	public scroll(x: number, y: number) {
		x = x | 0;
		y = y | 0;

		// 0, 0 scroll - is not scroll
		if (!x && !y) return;

		this._adaptee.copyPixels(
			this._adaptee, this._adaptee.rect, new APoint(x,y) , null, null, false);
		//console.log('scroll not implemented yet in flash/BitmapData');
	}

	public threshold(
		sourceBitmap: BitmapData,
		sourceRect: Rectangle,
		destPoint: Point,
		operation: string,
		threshold: number,
		color: number,
		mask: number,
		copySource: boolean
	): number {
		this._adaptee.threshold(
			sourceBitmap.adaptee,
			sourceRect.adaptee,
			destPoint.adaptee,
			operation,
			threshold,
			color,
			mask,
			copySource
		);

		return 0; //number of pixels is not implemented
	}

	public unlock(): void {
		this._adaptee.unlock();
	}

	public _addOwner(owner: IBitmapDataOwner) {
		//if (this._owners.indexOf(owner) == -1) this._owners.push(owner);
	}

	public _removeOwner(owner: IBitmapDataOwner) {
		// const index: number = this._owners.indexOf(owner);

		// if (index != -1) {
		// 	this._owners.splice(index, 1);

		// 	if (this._owners.length === 0)
		// 		this._adaptee.clear();
		// }
	}
}
