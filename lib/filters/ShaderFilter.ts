import { BitmapFilter } from './BitmapFilter';
import { Shader } from '../display/Shader';
import { BitmapData } from '../display/BitmapData';
import { Rectangle } from '../geom/Rectangle';
import { Point } from '../geom/Point';
import { SecurityDomain } from '../SecurityDomain';
import { Settings } from '../Settings';
import { evaluatePBJ, PBJEvalOptions } from '../display/pixelbender/PBJEvaluator';
import { pbjTypeComponentCount } from '../display/pixelbender/PBJParser';
import {
	bitmapDataToSampler,
	PBJJobSnapshot,
	snapshotShader,
	writeOutputToBitmapData,
	writeRGBA8ToBitmapData
} from '../display/pixelbender/PBJRuntime';
import {
	buildExtraTextures,
	buildParamUniforms,
	transpilePBJToGLSL
} from '../display/pixelbender/PBJToGLSL';
import { evaluatePBJWebGLRGBA8 } from '../display/pixelbender/PBJWebGL';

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
		const outChannels = pbjTypeComponentCount(snap.program.outParam.type) || 4;
		const evalOpts: PBJEvalOptions = {
			width: outW,
			height: outH,
			offsetX: -ext[0],
			offsetY: -ext[1],
			clampOOB: false,
			samplers: snap.samplers,
			params: snap.params,
		};

		const rgba = evaluatePBJWebGLRGBA8(snap.program, evalOpts);
		if (rgba !== null) {
			writeRGBA8ToBitmapData(rgba, outChannels, outW, outH, destBitmap, dx - ext[0], dy - ext[1]);
			return;
		}
		const outBuf = evaluatePBJ(snap.program, evalOpts);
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
		const outChannels = pbjTypeComponentCount(snap.job.program.outParam.type) || 4;
		const outBmp = new sec.flash.display.BitmapData(outW, outH, true, 0);
		const evalOpts: PBJEvalOptions = {
			width: outW,
			height: outH,
			offsetX: -snap.leftExt,
			offsetY: -snap.topExt,
			clampOOB: false,
			samplers,
			params: snap.job.params,
		};

		const rgba = evaluatePBJWebGLRGBA8(snap.job.program, evalOpts);
		if (rgba !== null) {
			writeRGBA8ToBitmapData(rgba, outChannels, outW, outH, outBmp, 0, 0);
			return { bitmap: outBmp, offsetX: -snap.leftExt, offsetY: -snap.topExt };
		}
		const outBuf = evaluatePBJ(snap.job.program, evalOpts);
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

	// Build an AwayJS stage WebGL filter descriptor for live Stage GPU rendering.
	public toAwayObject(): any {
		if (!Settings.ENABLE_PIXELBENDER_WEBGL) {
			return null;
		}
		const snap = this._createSnapshot();
		if (!snap) {
			return null;
		}
		const glsl = transpilePBJToGLSL(snap.job.program, { clampOOB: false, glsl300: false });
		if (!glsl) {
			return null;
		}
		const rawUniforms = buildParamUniforms(snap.job.program, snap.job.params);
		const uniforms: { name: string; values: number[] }[] = new Array(rawUniforms.length);
		for (let i = 0; i < rawUniforms.length; i++) {
			uniforms[i] = { name: rawUniforms[i].name, values: rawUniforms[i].values };
		}
		const extraTextures = buildExtraTextures(snap.job.program, snap.job.samplers);
		return {
			filterName: 'shader',
			fragmentGLSL: glsl.fragment,
			uniforms,
			extraTextures,
			leftExt: snap.leftExt,
			topExt: snap.topExt,
			rightExt: snap.rightExt,
			bottomExt: snap.bottomExt,
			// outCoord (0,0) is the input top-left, as on the CPU path.
			offsetX: -snap.leftExt,
			offsetY: -snap.topExt,
		};
	}
}
