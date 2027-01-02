import { EventDispatcher } from '../events/EventDispatcher';
import { ShaderEvent } from '../events/ShaderEvent';
import { SecurityDomain } from '../SecurityDomain';
import { BitmapData } from './BitmapData';
import { Shader } from './Shader';
import { evaluatePBJ, PBJEvalOptions } from './pixelbender/PBJEvaluator';
import { pbjTypeComponentCount } from './pixelbender/PBJParser';
import {
	PBJErrors,
	PBJJobSnapshot,
	endJitProbe,
	evaluateJitSnapshot,
	runJitJob,
	snapshotShader,
	validateTarget,
	writeOutputToTarget,
	writeRGBA8ToBitmapData
} from './pixelbender/PBJRuntime';
import { evaluatePBJWebGLFloat, evaluatePBJWebGLRGBA8 } from './pixelbender/PBJWebGL';

function runShaderJob(
	sec: SecurityDomain,
	target: any,
	snap: PBJJobSnapshot,
	w: number,
	h: number
): void {
	const evalOpts: PBJEvalOptions = {
		width: w,
		height: h,
		clampOOB: true,
		samplers: snap.samplers,
		params: snap.params,
	};

	if (sec.flash.display.BitmapData.axIsType(target)) {
		const outChannels = pbjTypeComponentCount(snap.program.outParam.type) || 4;
		if (outChannels < 3) {
			sec.throwError('ArgumentError', PBJErrors.FragmentOutputType);
		}
		const rgba = evaluatePBJWebGLRGBA8(snap.program, evalOpts);
		if (rgba !== null) {
			writeRGBA8ToBitmapData(rgba, outChannels, w, h, target as BitmapData, 0, 0);
			return;
		}
		const outBuf = evaluatePBJ(snap.program, evalOpts);
		writeOutputToTarget(sec, target, outBuf, snap.program, w, h);
		return;
	}

	const glOut = evaluateJitSnapshot(snap, w, h) || evaluatePBJWebGLFloat(snap.program, evalOpts, true);
	if (glOut !== null) {
		writeOutputToTarget(sec, target, glOut, snap.program, w, h);
		return;
	}
	const outBuf = evaluatePBJ(snap.program, evalOpts);
	writeOutputToTarget(sec, target, outBuf, snap.program, w, h);
}

export class ShaderJob extends EventDispatcher {
	public static classInitializer: any = null;
	public static classSymbols: string[] = null;
	public static instanceSymbols: string[] = null;

	private _shader: Shader = null;
	private _target: any = null;
	private _width: number = 0;
	private _height: number = 0;
	private _progress: number = 0;
	private _timerId: any = null;
	private _cancelled: boolean = false;

	constructor(shader: Shader = null, target: any = null, width: number = 0, height: number = 0) {
		super();
		this._shader = shader;
		this._target = target;
		this._width = width | 0;
		this._height = height | 0;
	}

	public get shader(): Shader {
		return this._shader;
	}

	public set shader(value: Shader) {
		this._shader = value;
	}

	public get target(): any {
		return this._target;
	}

	public set target(value: any) {
		this._target = value;
	}

	public get width(): number {
		return this._width;
	}

	public set width(value: number) {
		this._width = value | 0;
	}

	public get height(): number {
		return this._height;
	}

	public set height(value: number) {
		this._height = value | 0;
	}

	public get progress(): number {
		return this._progress;
	}

	public start(waitForCompletion: boolean = false): void {
		const sec = this.sec as SecurityDomain;
		const target = this._target;

		// Validate shader bytecode first, then target, then inputs.
		if (!this._shader || !this._shader.data || !this._shader.data._program) {
			snapshotShader(sec, this._shader);
		}
		validateTarget(sec, target);
		const probe = waitForCompletion && !sec.flash.display.BitmapData.axIsType(target);
		if (probe && runJitJob(sec, this._shader, target, this._width | 0, this._height | 0)) {
			this._cancelled = false;
			this._progress = 1;
			return;
		}
		const snap: PBJJobSnapshot = snapshotShader(sec, this._shader, undefined, !!waitForCompletion);

		let w = this._width | 0;
		let h = this._height | 0;
		if (sec.flash.display.BitmapData.axIsType(target)) {
			if (w <= 0) w = (target as BitmapData).width;
			if (h <= 0) h = (target as BitmapData).height;
		}

		this._cancelled = false;
		this._progress = 0;

		if (waitForCompletion) {
			runShaderJob(sec, target, snap, w, h);
			if (probe) endJitProbe();
			this._progress = 1;
			return;
		}

		// Async execution: run on next macrotask and dispatch ShaderEvent.COMPLETE unless cancelled.
		if (this._timerId !== null) {
			clearTimeout(this._timerId);
			this._timerId = null;
		}
		this._timerId = setTimeout(() => {
			this._timerId = null;
			if (this._cancelled) return;

			runShaderJob(sec, target, snap, w, h);
			if (this._cancelled) return;

			this._progress = 1;

			const bmp = sec.flash.display.BitmapData.axIsType(target) ? target : null;
			const ba = sec.flash.utils.ByteArray.axIsType(target) ? target : null;
			const vec = sec.Float64Vector.axIsType(target) ? target : null;
			const evt = sec.flash.events.ShaderEvent.axClass.axConstruct([
				ShaderEvent.COMPLETE, false, false, bmp, ba, vec
			]);
			this.dispatchEvent(evt);
		}, 0);
	}

	public cancel(): void {
		this._cancelled = true;
		if (this._timerId !== null) {
			clearTimeout(this._timerId);
			this._timerId = null;
		}
	}
}
