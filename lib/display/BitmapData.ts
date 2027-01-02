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

function flushOpenShaderFills(source: any): void {
	if (!source)
		return;
	const g = source.graphics;
	if (g && typeof g._flushOpenShaderFill === 'function')
		g._flushOpenShaderFill();
	if (typeof source.numChildren === 'number' && typeof source.getChildAt === 'function') {
		for (let i = 0; i < source.numChildren; i++)
			flushOpenShaderFills(source.getChildAt(i));
	}
}

const ALER_TABLE: StringMap<boolean> = {};
const ALERT_ONCE = (id: string, message: string) => {
	if (ALER_TABLE[id]) return;
	console.warn(`${id}:`, message);
	ALER_TABLE[id] = true;
};

const BLUR_GROWTH_PER_QUALITY: number[] = [
	0.0, 1.0, 2.1, 2.7, 3.1, 3.5, 3.8, 4.0, 4.2, 4.4, 4.6, 5.0, 6.0, 6.0, 7.0, 7.0
];

function growthPerQuality(quality: number): number {
	let q = quality | 0;
	if (q < 0) q = 0;
	if (q > 15) q = 15;
	return BLUR_GROWTH_PER_QUALITY[q];
}

function blurGrowth(size: number, quality: number): number {
	return Math.round(Math.round(Math.max(1, size) * growthPerQuality(quality)) / 2);
}

function roundTiesEven(v: number): number {
	const f = Math.floor(v);
	const d = v - f;
	if (d > 0.5) return f + 1;
	if (d < 0.5) return f;
	return (f % 2 === 0) ? f : f + 1;
}

function glowGrowth(size: number, quality: number): number {
	return roundTiesEven(Math.max(1, size) * growthPerQuality(quality) / 2 + 0.5);
}

function pixelOffset(offset: number): number {
	const o = Math.round(offset * 256) / 256;
	if (o < -256) return Math.trunc(o);
	return Math.floor(o);
}

function offsetMargins(blurX: number, blurY: number, quality: number, angle: number, distance: number, bevel: boolean): number[] {
	const growX = glowGrowth(blurX, quality);
	const growY = glowGrowth(blurY, quality);
	const rad = angle * Math.PI / 180;
	const ox = pixelOffset(distance * Math.cos(rad));
	const oy = pixelOffset(distance * Math.sin(rad));
	if (bevel) {
		const mx = growX + Math.abs(ox);
		const my = growY + Math.abs(oy);
		return [mx, my, mx, my];
	}
	return [
		Math.max(0, growX - ox),
		Math.max(0, growY - oy),
		Math.max(0, growX + ox),
		Math.max(0, growY + oy)
	];
}

function displacementGrowth(filter: any): number[] {
	const map = filter.mapBitmap;
	if (!map) return [0, 0];
	const cx = filter.componentX | 0;
	const cy = filter.componentY | 0;
	let devX = 0;
	let devY = 0;
	const w = map.width;
	const h = map.height;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const px = map.getPixel32(x, y) >>> 0;
			const a = (px >>> 24) & 0xff;
			const r = (px >>> 16) & 0xff;
			const g = (px >>> 8) & 0xff;
			const b = px & 0xff;
			const al = a;
			devX = Math.max(devX, channelDeviation(cx, r, g, b, al));
			devY = Math.max(devY, channelDeviation(cy, r, g, b, al));
		}
	}
	return [channelGrowth(cx, devX, filter.scaleX), channelGrowth(cy, devY, filter.scaleY)];
}

function channelDeviation(component: number, r: number, g: number, b: number, a: number): number {
	let v = -1;
	if (component === 1) v = r;
	else if (component === 2) v = g;
	else if (component === 4) v = b;
	else if (component === 8) v = a;
	if (v < 0) return 0;
	return Math.abs(v - 128);
}

function channelGrowth(component: number, deviation: number, scale: number): number {
	if (component !== 1 && component !== 2 && component !== 4 && component !== 8) return 0;
	if (scale !== scale) return 0;
	const sc = Math.min(65535, Math.abs(scale));
	return Math.floor(deviation * sc / 256);
}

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
		flushOpenShaderFills(source);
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
		flushOpenShaderFills(source);
		const snaps: ShaderFilterSnapshot[] = source && source._shaderFilterSnapshots;
		if (snaps && snaps.length > 0) {
			const sec = this.sec as SecurityDomain;
			let curBmp: BitmapData = null;
			let ownsCur = false;
			let totalOffX = 0;
			let totalOffY = 0;
			// Fast path for Bitmap with no other filters: read its BitmapData directly.
			if (sec.flash.display.BitmapData.axIsType(source.bitmapData) && (!source.adaptee.filters || source.adaptee.filters.length === 0)) {
				curBmp = source.bitmapData;
			} else {
				const b = source.getBounds(source);
				const bx = Math.floor(b.x);
				const by = Math.floor(b.y);
				const w = Math.max(1, Math.ceil(b.right) - bx);
				const h = Math.max(1, Math.ceil(b.bottom) - by);
				curBmp = new sec.flash.display.BitmapData(w, h, true, 0);
				const shift = new sec.flash.geom.Matrix(1, 0, 0, 1, -bx, -by);
				curBmp.adaptee.draw(source.adaptee, shift.adaptee);
				ownsCur = true;
				totalOffX = bx;
				totalOffY = by;
			}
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
		const filters = sec.flash.filters;
		const bw = this.width;
		const bh = this.height;

		if (filter && filters.ShaderFilter.axIsType(filter)) {
			const ext = (<ShaderFilter> filter)._getExtensions();
			return new sec.flash.geom.Rectangle(-ext[0], -ext[1], bw + ext[0] + ext[2], bh + ext[1] + ext[3]);
		}

		let x0 = sourceRect ? sourceRect.x : 0;
		let y0 = sourceRect ? sourceRect.y : 0;
		let x1 = sourceRect ? sourceRect.x + sourceRect.width : 0;
		let y1 = sourceRect ? sourceRect.y + sourceRect.height : 0;
		x0 = Math.max(0, x0);
		y0 = Math.max(0, y0);
		x1 = Math.min(bw, x1);
		y1 = Math.min(bh, y1);
		if (x0 > x1 || y0 > y1) {
			const none = (1 << 27) - 1;
			return new sec.flash.geom.Rectangle(none, none, 0, 0);
		}

		let left = 0, top = 0, right = 0, bottom = 0;
		let clip = false;
		const f: any = filter;

		if (filter && filters.BlurFilter.axIsType(filter)) {
			left = right = blurGrowth(f.blurX, f.quality);
			top = bottom = blurGrowth(f.blurY, f.quality);
		} else if (filter && filters.GlowFilter.axIsType(filter)) {
			left = right = glowGrowth(f.blurX, f.quality);
			top = bottom = glowGrowth(f.blurY, f.quality);
			clip = !!f.inner;
		} else if (filter && filters.DropShadowFilter.axIsType(filter)) {
			const m = offsetMargins(f.blurX, f.blurY, f.quality, f.angle, f.distance, false);
			left = m[0]; top = m[1]; right = m[2]; bottom = m[3];
			clip = !!f.inner;
		} else if (filter && filters.GradientGlowFilter.axIsType(filter)) {
			const m = offsetMargins(f.blurX, f.blurY, f.quality, f.angle, f.distance, false);
			left = m[0]; top = m[1]; right = m[2]; bottom = m[3];
			clip = f.type === 'inner';
		} else if (filter && (filters.BevelFilter.axIsType(filter) || filters.GradientBevelFilter.axIsType(filter))) {
			const m = offsetMargins(f.blurX, f.blurY, f.quality, f.angle, f.distance, true);
			left = m[0]; top = m[1]; right = m[2]; bottom = m[3];
			clip = f.type === 'inner';
		} else if (filter && filters.ConvolutionFilter.axIsType(filter)) {
			left = right = (f.matrixX / 2) | 0;
			top = bottom = (f.matrixY / 2) | 0;
		} else if (filter && filters.DisplacementMapFilter.axIsType(filter)) {
			const g = displacementGrowth(f);
			left = right = g[0];
			top = bottom = g[1];
			clip = f.mode !== 'color';
		}

		let rx0 = x0 - left;
		let ry0 = y0 - top;
		let rx1 = x1 + right;
		let ry1 = y1 + bottom;
		if (clip) {
			rx0 = Math.max(0, rx0);
			ry0 = Math.max(0, ry0);
			rx1 = Math.min(bw, rx1);
			ry1 = Math.min(bh, ry1);
			if (rx0 > rx1 || ry0 > ry1) {
				const none = (1 << 27) - 1;
				return new sec.flash.geom.Rectangle(none, none, 0, 0);
			}
		}
		return new sec.flash.geom.Rectangle(rx0, ry0, rx1 - rx0, ry1 - ry0);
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
