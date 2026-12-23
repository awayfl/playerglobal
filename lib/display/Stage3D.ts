import { GenericVector, Multiname, NamespaceType } from '@awayfl/avm2';
import { AVMStage } from '@awayfl/swf-loader';
import { EventDispatcher } from '../events/EventDispatcher';
import { Event } from '../events/Event';
import { ErrorEvent } from '../events/ErrorEvent';
import { Context3D } from '../display3D/Context3D';
import { Context3DProfile } from '../display3D/Context3DProfile';

const SUPPORTED_PROFILES = [
	Context3DProfile.STANDARD_EXTENDED,
	Context3DProfile.STANDARD,
	Context3DProfile.STANDARD_CONSTRAINED,
	Context3DProfile.BASELINE_EXTENDED,
	Context3DProfile.BASELINE,
	Context3DProfile.BASELINE_CONSTRAINED,
];

export class Stage3D extends EventDispatcher {
	static axClass: any;
	static classInitializer: any = null;

	private _x: number = 0;
	private _y: number = 0;
	private _visible: boolean = true;
	private _context3D: Context3D = null;
	private _canvas: HTMLCanvasElement = null;
	private _entry: any = null;
	private _index: number = 0;

	constructor() {
		super();
	}

	public _setIndex(index: number): void {
		this._index = index;
		this._x = 0;
		this._y = 0;
		this._visible = true;
		this._context3D = null;
		this._canvas = null;
		this._entry = null;
	}

	public get context3D(): Context3D {
		return this._context3D;
	}

	public get x(): number {
		return this._x;
	}

	public set x(value: number) {
		this._x = +value;
		if (this._entry) {
			this._entry.x = this._x;
			this._syncLayout();
		}
	}

	public get y(): number {
		return this._y;
	}

	public set y(value: number) {
		this._y = +value;
		if (this._entry) {
			this._entry.y = this._y;
			this._syncLayout();
		}
	}

	public get visible(): boolean {
		return this._visible;
	}

	public set visible(value: boolean) {
		this._visible = !!value;
		if (this._entry) {
			this._entry.visible = this._visible;
			this._syncLayout();
		}
	}

	private _syncLayout(): void {
		try {
			(<any> AVMStage.instance()).updateStage3DLayout();
		} catch (_e) {
			// AVMStage may not be initialized in unit tests
		}
	}

	public _onBackBufferConfigured(width: number, height: number): void {
		if (this._entry) {
			this._entry.width = width;
			this._entry.height = height;
			this._syncLayout();
		}
	}

	public _onContextDisposed(recreate: boolean, profile: string): void {
		this._context3D = null;
		if (recreate) {
			if (this._entry) {
				this._entry.width = 0;
				this._entry.height = 0;
				this._syncLayout();
			}
			this.requestContext3D('auto', profile);
		} else {
			if (this._entry) {
				try {
					(<any> AVMStage.instance()).unregisterStage3D(this._entry);
				} catch (_e) {
					// ignore if no AVMStage
				}
				this._entry = null;
			}
			if (this._canvas) {
				if (this._canvas.parentNode) {
					this._canvas.parentNode.removeChild(this._canvas);
				}
				this._canvas = null;
			}
		}
	}

	public requestContext3D(
		_context3DRenderMode: string = 'auto',
		profile: string = Context3DProfile.BASELINE
	): void {
		const chosen = SUPPORTED_PROFILES.indexOf(profile) !== -1
			? profile
			: Context3DProfile.BASELINE;
		this._createContextAsync(chosen);
	}

	public requestContext3DMatchingProfiles(profiles: GenericVector): void {
		let chosen: string = null;
		if (profiles && profiles.length > 0) {
			for (let i = 0; i < profiles.length; i++) {
				const p = String(profiles.axGetPublicProperty(i));
				if (SUPPORTED_PROFILES.indexOf(p) !== -1) {
					chosen = p;
					break;
				}
			}
		}
		this._createContextAsync(chosen || Context3DProfile.BASELINE);
	}

	private _createContextAsync(profile: string): void {
		setTimeout(() => {
			if (!this._canvas && typeof document !== 'undefined') {
				this._canvas = document.createElement('canvas');
				this._canvas.id = 'stage3d_' + this._index;
				this._canvas.style.position = 'absolute';
				this._canvas.style.pointerEvents = 'none';
				this._canvas.style.visibility = 'hidden';
				document.body.appendChild(this._canvas);
			}

			const opts: WebGLContextAttributes = {
				alpha: true,
				antialias: false,
				depth: true,
				stencil: true,
				preserveDrawingBuffer: true,
				premultipliedAlpha: true,
			};

			let gl: WebGLRenderingContext = null;
			let isWebGL2 = false;
			if (this._canvas) {
				gl = this._canvas.getContext('webgl2', opts) as WebGLRenderingContext;
				if (gl) {
					isWebGL2 = true;
				} else {
					gl = (this._canvas.getContext('webgl', opts) ||
						this._canvas.getContext('experimental-webgl', opts)) as WebGLRenderingContext;
				}
			}

			if (!gl) {
				const errCls = this.sec.system.getClass(Multiname.FromFQNString('flash.events.ErrorEvent', NamespaceType.Public));
				this.dispatchEvent(<any> (errCls.axConstruct([ErrorEvent.ERROR, false, false, 'Context3D not available'])));
				return;
			}

			const ctxCls = this.sec.system.getClass(Multiname.FromFQNString('flash.display3D.Context3D', NamespaceType.Public));
			const ctx = ctxCls.axConstruct([]) as unknown as Context3D;
			ctx._init(this, this._canvas, gl, isWebGL2, profile);
			this._context3D = ctx;

			if (!this._entry) {
				this._entry = {
					canvas: this._canvas,
					x: this._x,
					y: this._y,
					width: 0,
					height: 0,
					visible: this._visible,
				};
				try {
					(<any> AVMStage.instance()).registerStage3D(this._entry);
				} catch (_e) {
					// ignore if no AVMStage
				}
			}

			const evtCls = this.sec.system.getClass(Multiname.FromFQNString('flash.events.Event', NamespaceType.Public));
			this.dispatchEvent(<any> (evtCls.axConstruct([Event.CONTEXT3D_CREATE])));
		}, 0);
	}
}
