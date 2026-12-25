import { ASObject } from '@awayfl/avm2';
import { EventDispatcher } from '../events/EventDispatcher';
import { ShaderEvent } from '../events/ShaderEvent';
import { SecurityDomain } from '../SecurityDomain';
import { BitmapData } from './BitmapData';
import { Shader } from './Shader';
import { evaluatePBJ } from './pixelbender/PBJEvaluator';
import { PBJJobSnapshot, snapshotShader, validateTarget, writeOutputToTarget } from './pixelbender/PBJRuntime';

export class ShaderJob extends EventDispatcher {
	public static classInitializer: any = null;
	public static classSymbols: string[] = null;
	public static instanceSymbols: string[] = null;

	private _shader: Shader = null;
	private _target: ASObject = null;
	private _width: number = 0;
	private _height: number = 0;
	private _progress: number = 0;
	private _timerId: any = null;
	private _cancelled: boolean = false;

	constructor(shader: Shader = null, target: ASObject = null, width: number = 0, height: number = 0) {
		super();
	}

	public get shader(): Shader {
		return this._shader;
	}

	public set shader(value: Shader) {
		this._shader = value;
	}

	public get target(): ASObject {
		return this._target;
	}

	public set target(value: ASObject) {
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
		const snap: PBJJobSnapshot = snapshotShader(sec, this._shader);

		let w = this._width | 0;
		let h = this._height | 0;
		if (sec.flash.display.BitmapData.axIsType(target)) {
			if (w <= 0) w = (target as BitmapData).width;
			if (h <= 0) h = (target as BitmapData).height;
		}

		this._cancelled = false;
		this._progress = 0;

		if (waitForCompletion) {
			const outBuf = evaluatePBJ(snap.program, {
				width: w,
				height: h,
				clampOOB: true,
				samplers: snap.samplers,
				params: snap.params,
			});
			writeOutputToTarget(sec, target, outBuf, snap.program, w, h);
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

			const outBuf = evaluatePBJ(snap.program, {
				width: w,
				height: h,
				clampOOB: true,
				samplers: snap.samplers,
				params: snap.params,
			});
			if (this._cancelled) return;

			writeOutputToTarget(sec, target, outBuf, snap.program, w, h);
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
