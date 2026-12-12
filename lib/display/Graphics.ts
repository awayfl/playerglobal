
import {
	Graphics as AwayGraphics,
	GraphicsPath as AwayGraphicsPath,
	GraphicsStrokeStyle,
	GraphicsFillStyle,
	GraphicsEndFill as AwayGraphicsEndFill,
	SolidFillStyle,
	GradientFillStyle,
	BitmapFillStyle,
	IGraphicsData as AwayIGraphicsData,
	TriangleCulling as AwayTriangleCulling,
} from '@awayjs/graphics';
import { ASObject, Float64Vector, Int32Vector } from '@awayfl/avm2';
import { IAssetAdapter, Matrix as AwayMatrix } from '@awayjs/core';
import { IContainer } from '@awayjs/view';
import { MovieClip as AwayMovieClip } from '@awayjs/scene';

import { ASArray, GenericVector, AXClass } from '@awayfl/avm2';
import { BitmapData } from './BitmapData';
import { LoaderInfo } from './LoaderInfo';
import { TriangleCulling } from './TriangleCulling';
import { SecurityDomain } from '../SecurityDomain';
import { Matrix } from '../geom/Matrix';
import { DisplayObject } from './DisplayObject';
import { DisplayObjectContainer } from './DisplayObjectContainer';
import { GraphicsStroke } from './GraphicsStroke';
import { LineScaleMode } from '@awayjs/renderer';
import { CapsStyle } from './CapsStyle';
import { JointStyle } from './JointStyle';
import { Sprite } from './Sprite';
import { IGraphicsData } from './IGraphicsData';

export class Graphics extends ASObject implements IAssetAdapter {

	static axClass: typeof Graphics & AXClass;

	public static currentAwayGraphics: AwayGraphics;

	static classInitializer: any = function (this: any) {
		// playerglobal.abcs Graphics is missing readGraphicsData, so linkClass never
		// installs $BgreadGraphicsData. AS3 then calls a missing function (Error #1006).
		const proto = this.dPrototype;
		if (!proto)
			return;
		if (typeof proto.readGraphicsData === 'function')
			proto.$BgreadGraphicsData = proto.readGraphicsData;
	};

	private _adaptee: AwayGraphics;

	/**
	 * True once clear() has given this wrapper its own private AwayGraphics.
	 * Reset whenever the wrapper is retargeted to another AwayGraphics.
	 */
	private _ownsAdaptee: boolean = false;

	constructor(adaptee: AwayGraphics = null) {
		super();
		this._setAdaptee(adaptee);
	}

	/**
	 * Point this wrapper at a (possibly different) AwayGraphics. Called by the
	 * owning Shape/Sprite when its AwayJS graphics object changes, so the AS3
	 * Graphics instance stays the same for the lifetime of its display object.
	 *
	 * Note: this wrapper never stores a reference to its owning display object.
	 * Timeline shape symbols share one AwayGraphics between all instances, and
	 * that AwayGraphics lives as long as the symbol; anything reachable from it
	 * (including its adapter) must not reach back into a display list.
	 */
	public _setAdaptee(adaptee: AwayGraphics): void {
		const next = adaptee || new AwayGraphics();
		const prev = this._adaptee;

		if (prev === next)
			return;

		if (prev && prev._adapter === this)
			prev.adapter = null;

		this._adaptee = next;
		this._ownsAdaptee = false;
		next.adapter = this;
	}

	public dispose() {

	}

	public get adaptee(): AwayGraphics {
		return this._adaptee;
	}

	public static FromData(data: any, loaderInfo: LoaderInfo): Graphics {
		const graphics: Graphics = new (<SecurityDomain> this.sec).flash.display.Graphics();
		return graphics;
	}
	/*
	public getGraphicsData(): ShapeData {
		return this._graphicsData;
	}

	public getUsedTextures(): BitmapData[] {
		return this._textures;
	}*/

	public clear(): void {
		this._detachSharedGraphics();
		this.adaptee.clear();
	}

	/**
	 * Copy-on-write: clear() on one instance must not wipe an AwayGraphics that
	 * is also used by other instances (timeline shape symbols share one
	 * AwayGraphics per symbol and keep it in the timeline graphics pool).
	 * Give the owning display object a fresh, private AwayGraphics instead and
	 * leave the shared original intact.
	 */
	private _detachSharedGraphics(): void {
		const current = this._adaptee;
		// An owned graphics can still pick up shared shapes and a
		// sourceGraphics fallback through copyFrom(), so detach it again then.
		if (!current || (this._ownsAdaptee && !current.sourceGraphics))
			return;

		let owners = 0;
		current.forEachOwner(() => { owners++; });

		const owner = this._findOwner();
		const awayOwner: any = owner ? owner.adaptee : null;

		if (!awayOwner) {
			// Orphaned wrapper: never clear an AwayGraphics that something
			// else still displays or that shares shapes with a copy source,
			// otherwise clear in place.
			if (owners > 0 || current.sourceGraphics)
				this._takePrivateAdaptee(new AwayGraphics());
			return;
		}

		// MovieClip graphics are per instance (copyTo clones are caught by
		// sourceGraphics). An AwayJS Sprite owner may be a timeline shape holding
		// the symbol's shared AwayGraphics even with a single owner, so it is
		// detached once on its first clear(). Script-created Shape/Sprite also
		// use an AwayJS Sprite adaptee, so they pay one extra AwayGraphics here.
		const shared = owners > 1
			|| !!current.sourceGraphics
			|| !awayOwner.isAsset(AwayMovieClip);

		if (!shared)
			return;

		const fresh = new AwayGraphics();
		// The owner's graphics setter calls updateGraphics() on the AS3 owner,
		// which retargets this same wrapper to the fresh graphics.
		awayOwner.graphics = fresh;
		this._takePrivateAdaptee(fresh);
	}

	private _takePrivateAdaptee(fresh: AwayGraphics): void {
		this._setAdaptee(fresh);
		this._ownsAdaptee = true;
	}

	/**
	 * Sets a solid color and opacity as the fill for subsequent drawing commands.
	 *
	 * @see
	 * http://help.adobe.com/en_US/FlashPlatform/reference/actionscript/3/flash/display/Graphics.html#beginFill%28%29
	 * @param color
	 * @param alpha While any Number is a valid input, the value is clamped to [0,1] and then scaled
	 * to an integer in the interval [0,0xff].
	 */
	public beginFill(color: number /*uint*/, alpha: number = 1): void {
		if (alpha < 0)
			alpha = 0;
		if (alpha > 1)
			alpha = 1;
		this.adaptee.beginFill(color, alpha);
	}

	public beginGradientFill(type: string, colors: ASArray, alphas: ASArray, ratios: ASArray,
		matrix: Matrix = null, spreadMethod: string = 'pad',
		interpolationMethod: string = 'rgb', focalPointRatio: number = 0): void {
		this.adaptee.beginGradientFill(
		<any>type, colors.value, alphas.value, ratios.value, matrix?.adaptee,
		spreadMethod, interpolationMethod, focalPointRatio);
	}

	public beginBitmapFill(bitmap: BitmapData, matrix: Matrix = null,
		repeat: boolean = true, smooth: boolean = false): void {
		this.adaptee.beginBitmapFill(bitmap.adaptee, matrix?.adaptee, repeat, smooth);
	}

	public endFill(): void {
		this.adaptee.endFill();
	}

	//    beginShaderFill(shader: flash.display.Shader, matrix: flash.geom.Matrix = null): void {
	//      //shader = shader; matrix = matrix;
	//      release || notImplemented("public flash.display.Graphics::beginShaderFill"); return;
	//    }

	// AS3 passes LineScaleMode, caps and joints as strings. Map them to the
	// AwayJS enums here, so only the enums reach AwayJS Graphics. A missing
	// caps or joints value is ROUND.
	private static _lineScaleModes: Record<string, LineScaleMode> = {
		'normal': LineScaleMode.NORMAL,
		'none': LineScaleMode.NONE,
		'horizontal': LineScaleMode.HORIZONTAL,
		'vertical': LineScaleMode.VERTICAL
	};

	private static _capsStyles: Record<string, number> = {
		'none': CapsStyle.NONE,
		'round': CapsStyle.ROUND,
		'square': CapsStyle.SQUARE
	};

	private static _jointStyles: Record<string, number> = {
		'miter': JointStyle.MITER,
		'round': JointStyle.ROUND,
		'bevel': JointStyle.BEVEL
	};

	public lineStyle(thickness: number, color: number /*uint*/ = 0, alpha: number = 1,
		pixelHinting: boolean = false, scaleMode: string = 'normal', caps: string = null,
		joints: string = null, miterLimit: number = 3): void {
		this.adaptee.lineStyle(
			thickness, color, alpha, pixelHinting,
			Graphics._lineScaleModes[scaleMode] ?? LineScaleMode.NORMAL,
			caps == null ? CapsStyle.ROUND : (Graphics._capsStyles[caps] ?? CapsStyle.ROUND),
			joints == null ? JointStyle.ROUND : (Graphics._jointStyles[joints] ?? JointStyle.ROUND),
			miterLimit);
	}

	public lineGradientStyle(type: string, colors: ASArray, alphas: ASArray, ratios: ASArray,
		matrix: Matrix = null, spreadMethod: string = 'pad',
		interpolationMethod: string = 'rgb', focalPointRatio: number = 0): void {
		this.adaptee.lineGradientStyle(
			<any>type, colors.value, alphas.value, ratios.value,
			matrix?.adaptee, spreadMethod, interpolationMethod, focalPointRatio);
	}

	public lineBitmapStyle(bitmap: BitmapData, matrix: Matrix = null,
		repeat: boolean = true, smooth: boolean = false): void {
		this.adaptee.lineBitmapStyle(bitmap.adaptee, matrix?.adaptee, repeat, smooth);
	}

	public drawRect(x: number, y: number, width: number, height: number): void {
		this.adaptee.drawRect(x, y, width, height);
	}

	public drawRoundRect(x: number, y: number, width: number, height: number, ellipseWidth: number,
		ellipseHeight: number): void {
		this.adaptee.drawRoundRect(x, y, width, height, ellipseWidth, ellipseHeight);

	}

	public drawRoundRectComplex(x: number, y: number, width: number, height: number,
		topLeftRadius: number, topRightRadius: number,
		bottomLeftRadius: number,
		bottomRightRadius: number): void {

		this.adaptee.drawRoundRectComplex(
			x, y, width, height, topLeftRadius, topRightRadius, bottomLeftRadius, bottomRightRadius);

	}

	public drawCircle(x: number, y: number, radius: number): void {
		this.adaptee.drawCircle(x, y, radius);
	}

	/**
	 * Here x and y are the top-left coordinates of the bounding box of the
	 * ellipse not the center as is the case for circles.
	 */
	public drawEllipse(x: number, y: number, width: number, height: number): void {
		this.adaptee.drawEllipse(x, y, width, height);
	}

	public moveTo(x: number, y: number): void {
		this.adaptee.moveTo(x, y);
	}

	public lineTo(x: number, y: number): void {
		this.adaptee.lineTo(x, y);
	}

	public curveTo(controlX: number, controlY: number, anchorX: number, anchorY: number): void {
		this.adaptee.curveTo(controlX, controlY, anchorX, anchorY);
	}

	public cubicCurveTo(controlX1: number, controlY1: number, controlX2: number, controlY2: number,
		anchorX: number, anchorY: number): void {
		this.adaptee.cubicCurveTo(controlX1, controlY1, controlX2, controlY2, anchorX, anchorY);
	}

	public copyFrom(sourceGraphics: Graphics): void {
		this.adaptee.copyFrom(sourceGraphics.adaptee);
	}

	public drawPath(commands: Int32Vector, data: Float64Vector, winding: string = 'evenOdd'): void {
		const cmdArr = commands._view();
		const dataArr = data._view();
		if (!cmdArr.length || !dataArr.length)
			return;
		//@ts-ignore
		this.adaptee.drawPath(cmdArr, dataArr, winding);
	}

	public drawTriangles(vertices: Float64Vector, indices: Int32Vector = null,
		uvtData: Float64Vector = null, culling: string = TriangleCulling.NONE): void {
		if (!vertices)
			return;

		this.adaptee.drawTriangles(
			vertices._view(), indices?._view(), uvtData?._view(), Graphics._mapTriangleCulling(culling));
	}

	private static _mapTriangleCulling(culling: string): number {
		switch (culling) {
			case TriangleCulling.POSITIVE:
				return AwayTriangleCulling.POSITIVE;
			case TriangleCulling.NEGATIVE:
				return AwayTriangleCulling.NEGATIVE;
			default:
				return AwayTriangleCulling.NONE;
		}
	}

	public drawGraphicsData(graphicsData: GenericVector): void {
		if (!graphicsData)
			return;

		const len = graphicsData.length | 0;
		for (let i = 0; i < len; i++) {
			const item = graphicsData.axGetNumericProperty(i);
			if (item)
				this._drawGraphicsDataItem(item);
		}
	}

	public readGraphicsData(recurse: boolean = true): GenericVector {
		const result = new (<any> this.sec).ObjectVector();
		const owner = this._findOwner();
		this._collectGraphicsData(result, this.adaptee, owner, !!recurse, true);
		return result;
	}

	private _drawGraphicsDataItem(item: any): void {
		if (!item)
			return;

		const display = (<SecurityDomain> this.sec).flash.display;

		if (display.GraphicsSolidFill.axIsType(item)) {
			this.beginFill(item.color, item.alpha);
			return;
		}

		if (display.GraphicsGradientFill.axIsType(item)) {
			this.beginGradientFill(
				item.type, item.colors, item.alphas, item.ratios,
				item.matrix, item.spreadMethod, item.interpolationMethod, item.focalPointRatio);
			return;
		}

		if (display.GraphicsBitmapFill.axIsType(item)) {
			this.beginBitmapFill(item.bitmapData, item.matrix, item.repeat, item.smooth);
			return;
		}

		if (display.GraphicsEndFill.axIsType(item)) {
			this.endFill();
			return;
		}

		if (display.GraphicsStroke.axIsType(item)) {
			this._applyStroke(item);
			return;
		}

		if (display.GraphicsPath.axIsType(item)) {
			this.drawPath(item.commands, item.data, item.winding);
			return;
		}

		if (display.GraphicsTrianglePath.axIsType(item)) {
			this.drawTriangles(item.vertices, item.indices, item.uvtData, item.culling);
			return;
		}

		// Engine IGraphicsData (has data_type) can be forwarded directly.
		if (item.data_type && this.adaptee)
			this.adaptee.drawGraphicsData([item]);
	}

	private _applyStroke(stroke: GraphicsStroke): void {
		const fill: any = stroke.fill;
		let color = 0;
		let alpha = 1;

		const display = (<SecurityDomain> this.sec).flash.display;

		if (display.GraphicsSolidFill.axIsType(fill)) {
			color = fill.color;
			alpha = fill.alpha;
		}

		this.lineStyle(
			stroke.thickness, color, alpha,
			stroke.pixelHinting, stroke.scaleMode,
			stroke.caps, stroke.joints, stroke.miterLimit);

		if (display.GraphicsGradientFill.axIsType(fill)) {
			this.lineGradientStyle(
				fill.type, fill.colors, fill.alphas, fill.ratios,
				fill.matrix, fill.spreadMethod, fill.interpolationMethod, fill.focalPointRatio);
			return;
		}

		if (display.GraphicsBitmapFill.axIsType(fill)) {
			this.lineBitmapStyle(fill.bitmapData, fill.matrix, fill.repeat, fill.smooth);
		}
	}

	private _collectGraphicsData(
		result: GenericVector,
		awayGraphics: AwayGraphics | undefined,
		owner: DisplayObject,
		recurse: boolean,
		isRoot: boolean
	): void {
		if (!isRoot && (owner.visible === false || owner.adaptee.maskMode))
			return;

		if (awayGraphics) {
			// AIR: IGraphicsData is in the local space of the Graphics being read.
			// Recursed children are transformed into that object's space, not stage space.
			const matrix = isRoot ? new AwayMatrix() : this._concatenatedMatrix(owner);
			const items = awayGraphics.readGraphicsData();
			for (let i = 0; i < items.length; i++) {
				const as3 = this._toAS3GraphicsData(items[i], matrix);
				if (as3)
					result.axSetNumericProperty(result.length, as3);
			}
		}

		if (!recurse || !owner || !(<SecurityDomain> this.sec).flash.display.DisplayObjectContainer.axIsType(owner))
			return;

		const container = <DisplayObjectContainer> owner;
		const n = container.numChildren;
		for (let i = 0; i < n; i++) {
			const child = container.getChildAt(i);
			if (child.visible === false || child.adaptee.maskMode)
				continue;

			this._collectGraphicsData(result, (<Sprite> child).graphics?.adaptee, child, true, false);
		}
	}

	/**
	 * Resolve the AS3 display object that owns this wrapper at call time from
	 * the AwayGraphics owner set (held weakly by AwayGraphics). The owner is
	 * the one whose AS3 adapter exposes this exact wrapper as its graphics,
	 * which stays exact when several timeline instances share one AwayGraphics.
	 */
	private _findOwner(): DisplayObject {
		let found: DisplayObject = null;

		this._adaptee.forEachOwner((awayOwner: IContainer) => {
			if (found)
				return;
			const adapter: Sprite = <Sprite> awayOwner.adapter;
			if (adapter.graphics === this)
				found = adapter;
		});
		return found;
	}

	private _concatenatedMatrix(obj: DisplayObject): AwayMatrix {
		const result = new AwayMatrix();
		const stack: AwayMatrix[] = [];
		let current: DisplayObject = obj;
		while (current) {
			const transform = current.adaptee && (<any> current.adaptee).transform;
			const local = transform && transform.matrix;
			if (local)
				stack.push(local);
			current = current.parent;
		}
		for (let i = stack.length - 1; i >= 0; i--)
			result.concat(stack[i]);
		return result;
	}

	private _toAS3GraphicsData(item: AwayIGraphicsData, concatenated: AwayMatrix): IGraphicsData {

		const display = (<SecurityDomain> this.sec).flash.display;
		const type = item.data_type;

		if (type == GraphicsFillStyle.data_type)
			return this._toAS3GraphicsData((<GraphicsFillStyle<any>> item).fillStyle, concatenated);

		if (type == SolidFillStyle.data_type) {
			const solid = <SolidFillStyle> item;
			// Engine colours can carry alpha bits (negative ints); AS3 color is 0xRRGGBB.
			return new display.GraphicsSolidFill(solid.color & 0xffffff, solid.alpha);
		}

		if (type == GradientFillStyle.data_type) {
			const gradient = <GradientFillStyle> item;
			const matrix = concatenated.clone();
			matrix.concat(gradient.matrix);
			return new display.GraphicsGradientFill(
				gradient.type,
				// gradient stops carry alpha bits like solid colours; AS3 colors are 0xRRGGBB
				this.sec.createArray(gradient.colors.map((color: number) => color & 0xffffff)),
				this.sec.createArray(gradient.alphas),
				this.sec.createArray(gradient.ratios),
				new (<SecurityDomain> this.sec).flash.geom.Matrix(matrix),
				gradient.spreadMethod,
				gradient.interpolationMethod,
				gradient.focalPointRatio
			);
		}

		if (type == BitmapFillStyle.data_type) {
			const bitmap = <BitmapFillStyle> item;
			const matrix = concatenated.clone();
			matrix.concat(bitmap.matrix);
			return new display.GraphicsBitmapFill(
				<BitmapData> bitmap.image.adapter,
				new (<SecurityDomain> this.sec).flash.geom.Matrix(matrix),
				bitmap.repeat !== false,
				!!bitmap.smooth
			);
		}

		if (type == AwayGraphicsEndFill.data_type)
			return new display.GraphicsEndFill();

		if (type == GraphicsStrokeStyle.data_type) {
			const stroke = <GraphicsStrokeStyle<any>> item;
			const fill = this._toAS3GraphicsData(this._strokeFill(stroke), concatenated);
			return new display.GraphicsStroke(
				stroke.thickness,
				false,
				'normal',
				'none',
				'round',
				3,
				fill
			);
		}

		if (type == AwayGraphicsPath.data_type) {
			const path = <AwayGraphicsPath> item;
			const winding = path.winding === 'nonZero' ? 'nonZero' : 'evenOdd';
			const commands = this._toInt32Vector(path.commands);
			const data = this._toFloat64Vector(this._transformPairs(path.data, concatenated));
			return new display.GraphicsPath(commands, data, winding);
		}

		return null;
	}

	private _strokeFill(stroke: GraphicsStrokeStyle<any>): AwayIGraphicsData {
		let fill: any = stroke.fillStyle;
		if (fill && fill.data_type == GraphicsFillStyle.data_type)
			fill = fill.fillStyle;
		return fill;
	}

	private _transformPairs(data: number[], matrix: AwayMatrix): number[] {
		if (!data)
			return [];
		if (!matrix || data.length < 2)
			return data;

		const raw = matrix.rawData;
		const a = raw[0], b = raw[1], c = raw[2], d = raw[3], tx = raw[4], ty = raw[5];
		if (a === 1 && b === 0 && c === 0 && d === 1 && tx === 0 && ty === 0)
			return data;

		const out = data.slice();
		for (let i = 0; i + 1 < out.length; i += 2) {
			const x = out[i];
			const y = out[i + 1];
			out[i] = a * x + c * y + tx;
			out[i + 1] = b * x + d * y + ty;
		}
		return out;
	}

	private _toInt32Vector(values: number[]): Int32Vector {
		const list = values || [];
		const vector = new this.sec.Int32Vector(list.length, false);
		for (let i = 0; i < list.length; i++)
			vector.axSetNumericProperty(i, list[i]);
		return vector;
	}

	private _toFloat64Vector(values: number[]): Float64Vector {
		const list = values || [];
		const vector = new this.sec.Float64Vector(list.length, false);
		for (let i = 0; i < list.length; i++)
			vector.axSetNumericProperty(i, +list[i]);
		return vector;
	}
}
