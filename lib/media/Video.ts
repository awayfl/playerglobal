import { Rectangle } from '@awayjs/core';
import { BitmapImage2D } from '@awayjs/stage';
import { Billboard, DisplayObject as AwayDisplayObject } from '@awayjs/scene';
import { MaterialManager } from '@awayjs/graphics';
import { PickEntity } from '@awayjs/view';
import { EmbeddedVideoPlayer, EmbeddedVideoStream } from '@awayfl/swf-loader';
import { DisplayObject } from '../display/DisplayObject';
import { NetStream } from '../net/NetStream';

export class Video extends DisplayObject {
	static classInitializer: any = null;
	static forceNativeConstructor: boolean = true;

	private _stream: NetStream;
	private _deblocking: number;
	private _smoothing: boolean;
	private _vw: number;
	private _vh: number;
	private _embedded: EmbeddedVideoPlayer;

	constructor(width: number = 320, height: number = 240) {
		super();
		this._stream = null;
		this._deblocking = 0;
		this._smoothing = false;
		this._vw = 0;
		this._vh = 0;
		this._embedded = null;
		width = width === undefined ? 320 : width | 0;
		height = height === undefined ? 240 : height | 0;
		const symbol: any = (<any> this)._symbol;
		if (symbol && symbol.videoStream) {
			const s: EmbeddedVideoStream = symbol.videoStream;
			width = s.width;
			height = s.height;
			this._deblocking = s.deblocking;
			this._smoothing = s.smoothing;
			if (s.frames.length) {
				const p = this._embedded = new EmbeddedVideoPlayer(s);
				(<any> this._adaptee).videoPlayer = {
					showFrame: (i: number) => {
						if (p.showFrame(i) && !this._stream)
							this._updateFrame(p.image);
					}
				};
				// A frame decoded once the lazy WASM decoder is ready is attached here
				p.onFrame = () => {
					if (!this._stream)
						this._updateFrame(p.image);
				};
			}
		} else if (width <= 0 || height <= 0) {
			width = 320;
			height = 240;
		}
		this._setSize(width, height);
		this._adaptee.style.sampler.smooth = this._smoothing;
	}

	protected createAdaptee(): AwayDisplayObject {
		return new Billboard(MaterialManager.getMaterialForBitmap(), 'auto', false);
	}

	// Keep the display size independent of the frame size
	private _setSize(w: number, h: number): void {
		const b: any = this._adaptee;
		b._updateDimensions = function () {
			b._billboardWidth = w;
			b._billboardHeight = h;
			b._billboardRect = new Rectangle(0, 0, w, h);
			b.invalidate();
			b.invalidateElements();
			b._width = w * b.scaleX;
			b._height = h * b.scaleY;
		};
		b._acceptTraverser = function (traverser: any) {
			if (b.style.image || traverser instanceof PickEntity)
				Billboard.prototype._acceptTraverser.call(b, traverser);
		};
		b._updateDimensions();
	}

	public _updateFrame(image: BitmapImage2D): void {
		if (!this._adaptee || !image) return;
		this._vw = image.width;
		this._vh = image.height;
		if (this._adaptee.style.image !== image)
			this._adaptee.style.image = image;
	}

	public dispose(): void {
		if (this._embedded) {
			this._embedded.close();
			this._embedded = null;
		}
		this.attachNetStream(null);
	}

	get deblocking(): number { return this._deblocking; }
	set deblocking(v: number) { this._deblocking = v | 0; }

	get smoothing(): boolean { return this._smoothing; }
	set smoothing(v: boolean) {
		this._smoothing = !!v;
		this._adaptee.style.sampler.smooth = this._smoothing;
	}

	get videoWidth(): number { return this._vw; }
	get videoHeight(): number { return this._vh; }

	clear(): void {
		this._adaptee.style.image = null;
	}

	attachNetStream(netStream: NetStream): void {
		if (this._stream)
			this._stream._removeView(this);
		this._stream = netStream || null;
		if (this._stream)
			this._stream._addView(this);
	}

	attachCamera(_camera: any): void {}
}
