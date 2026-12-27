import { BitmapFilter } from './BitmapFilter';
import { Shader } from '../display/Shader';
import { BitmapData } from '../display/BitmapData';
import { Rectangle } from '../geom/Rectangle';
import { Point } from '../geom/Point';
import { SecurityDomain } from '../SecurityDomain';
import { evaluatePBJ } from '../display/pixelbender/PBJEvaluator';
import { pbjTypeComponentCount } from '../display/pixelbender/PBJParser';
import {
	bitmapDataToSampler,
	PBJJobSnapshot,
	snapshotShader,
	writeOutputToBitmapData
} from '../display/pixelbender/PBJRuntime';

export interface ShaderFilterSnapshot {
	job: PBJJobSnapshot;
	leftExt: number;
	topExt: number;
	rightExt: number;
	bottomExt: number;
}

export class ShaderFilter extends BitmapFilter {
	public static axClass: typeof ShaderFilter;
	public static classInitializer: any = null;
	public static classSymbols: string[] = null;
	public static instanceSymbols: string[] = null;

	private _shader: Shader = null;
	private _extendByRect: Rectangle = null;

	constructor(shader: Shader = null) {
		super();
	}

	public get shader(): Shader {
		return this._shader;
	}

	public set shader(value: Shader) {
		this._shader = value;
	}

	// Native backing rectangle used by AS3 left/top/right/bottomExtension accessors.
	public get _extendBy(): Rectangle {
		if (!this._extendByRect) {
			const sec = this.sec as SecurityDomain;
			this._extendByRect = new sec.flash.geom.Rectangle(0, 0, 0, 0);
		}
		return this._extendByRect;
	}

	public set _extendBy(rect: Rectangle) {
		this._extendByRect = rect;
	}

	public _getExtensions(): number[] {
		const left = Math.max(0, (this.axGetPublicProperty('leftExtension') | 0));
		const top = Math.max(0, (this.axGetPublicProperty('topExtension') | 0));
		const right = Math.max(0, (this.axGetPublicProperty('rightExtension') | 0));
		const bottom = Math.max(0, (this.axGetPublicProperty('bottomExtension') | 0));
		return [left, top, right, bottom];
	}

	// Snapshot shader state and extensions (used by DisplayObject.filters copy-on-assign).
	public _createSnapshot(): ShaderFilterSnapshot | null {
		if (!this._shader || !this._shader.data || !this._shader.data._program) {
			return null;
		}
		const sec = this.sec as SecurityDomain;
		const job = snapshotShader(sec, this._shader, null);
		const ext = this._getExtensions();
		return {
			job,
			leftExt: ext[0],
			topExt: ext[1],
			rightExt: ext[2],
			bottomExt: ext[3],
		};
	}

	// Apply directly via BitmapData.applyFilter.
	public _applyToBitmapData(
		sourceBitmap: BitmapData,
		sourceRect: Rectangle,
		destBitmap: BitmapData,
		destPoint: Point
	): void {
		const sec = this.sec as SecurityDomain;
		const sx = sourceRect ? (sourceRect.x | 0) : 0;
		const sy = sourceRect ? (sourceRect.y | 0) : 0;
		const sw = sourceRect ? (sourceRect.width | 0) : sourceBitmap.width;
		const sh = sourceRect ? (sourceRect.height | 0) : sourceBitmap.height;
		const dx = destPoint ? (destPoint.x | 0) : 0;
		const dy = destPoint ? (destPoint.y | 0) : 0;

		const srcSampler = bitmapDataToSampler(sourceBitmap, sx, sy, sw, sh);
		const snap = snapshotShader(sec, this._shader, srcSampler);
		const ext = this._getExtensions();
		const outW = sw + ext[0] + ext[2];
		const outH = sh + ext[1] + ext[3];

		const outBuf = evaluatePBJ(snap.program, {
			width: outW,
			height: outH,
			offsetX: -ext[0],
			offsetY: -ext[1],
			clampOOB: false,
			samplers: snap.samplers,
			params: snap.params,
		});
		const outChannels = pbjTypeComponentCount(snap.program.outParam.type) || 4;
		writeOutputToBitmapData(outBuf, outChannels, outW, outH, destBitmap, dx - ext[0], dy - ext[1]);
	}

	// Apply a previously snapshotted ShaderFilter to a BitmapData, returning a new BitmapData.
	public static applySnapshot(
		sec: SecurityDomain,
		snap: ShaderFilterSnapshot,
		sourceBitmap: BitmapData
	): { bitmap: BitmapData; offsetX: number; offsetY: number } {
		const sw = sourceBitmap.width;
		const sh = sourceBitmap.height;
		const srcSampler = bitmapDataToSampler(sourceBitmap, 0, 0, sw, sh);
		const samplers = snap.job.samplers.slice();
		samplers[0] = srcSampler;

		const outW = sw + snap.leftExt + snap.rightExt;
		const outH = sh + snap.topExt + snap.bottomExt;

		const outBuf = evaluatePBJ(snap.job.program, {
			width: outW,
			height: outH,
			offsetX: -snap.leftExt,
			offsetY: -snap.topExt,
			clampOOB: false,
			samplers,
			params: snap.job.params,
		});
		const outChannels = pbjTypeComponentCount(snap.job.program.outParam.type) || 4;
		const outBmp = new sec.flash.display.BitmapData(outW, outH, true, 0);
		writeOutputToBitmapData(outBuf, outChannels, outW, outH, outBmp, 0, 0);
		return { bitmap: outBmp, offsetX: -snap.leftExt, offsetY: -snap.topExt };
	}

	public clone(): BitmapFilter {
		const sec = this.sec as SecurityDomain;
		const copy = sec.flash.filters.ShaderFilter.axClass.axConstruct([this._shader]);
		if (this._extendByRect) {
			copy._extendBy = this._extendByRect.clone();
		}
		return copy;
	}

	public toAwayObject(): any {
		return null;
	}
}
