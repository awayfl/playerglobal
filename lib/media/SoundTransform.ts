import { ASObject, AXClass } from '@awayfl/avm2';

/**
 * The SoundTransform class contains properties for volume and panning.
 *
 */
export class SoundTransform extends ASObject {

	static axClass: typeof SoundTransform & AXClass;
	// for AVM1:
	public axCallPublicProperty(value1: any, value2: any): any {
		console.log('axCallPublicProperty not implemented yet in flash/SoundTransform');
		return null;
	}

	public axGetPublicProperty(value: any): any {
		console.log('axGetPublicProperty not implemented yet in flash/SoundTransform');
		return null;
	}

	public axSetPublicProperty(value: any, value2: any): any {
		console.log('axSetPublicProperty not implemented yet in flash/SoundTransform');
		return null;
	}

	public axHasPublicProperty(value: any): any {
		console.log('axHasPublicProperty not implemented yet in flash/SoundTransform');
		return null;
	}

	public axDeletePublicProperty(value: any): any {
		console.log('axDeletePublicProperty not implemented yet in flash/SoundTransform');
		return null;
	}

	public axGetEnumerableKeys(): string[] {
		console.log('axGetEnumerableKeys not implemented yet in flash/SoundTransform');
		return [];
	}

	private _vol: number = 1;
	private _ll: number = 1;
	private _lr: number = 0;
	private _rl: number = 0;
	private _rr: number = 1;

	/**
	 * Creates a SoundTransform object.
	 * @param	vol	The volume, ranging from 0 (silent) to 1 (full volume).
	 * @param	panning	The left-to-right panning, ranging from -1 (full pan left) to 1 (full pan right).
	 * A value of 0 represents no panning (balanced center between right and left).
	 */
	constructor (vol: number = 1, panning: number = 0) {
		super();
		this._vol = vol;
		this.pan = panning;
	}

	public get leftToLeft (): number {
		return this._ll;
	}

	public set leftToLeft (leftToLeft: number) {
		this._ll = leftToLeft;
	}

	public get leftToRight (): number {
		return this._lr;
	}

	public set leftToRight (leftToRight: number) {
		this._lr = leftToRight;
	}

	public get pan (): number {
		if (this._lr != 0 || this._rl != 0)
			return 0;
		return 1 - this._ll * this._ll;
	}

	public set pan (value: number) {
		this._ll = Math.sqrt(1 - value);
		this._rr = Math.sqrt(1 + value);
		this._lr = 0;
		this._rl = 0;
	}

	public get rightToLeft (): number {
		return this._rl;
	}

	public set rightToLeft (rightToLeft: number) {
		this._rl = rightToLeft;
	}

	public get rightToRight (): number {
		return this._rr;
	}

	public set rightToRight (rightToRight: number) {
		this._rr = rightToRight;
	}

	public get volume (): number {
		return this._vol;
	}

	public set volume (value: number) {
		this._vol = (value > 1)
			? 1
			: (value < 0 ? 0 : value);
	}

	public static _copy(source: SoundTransform, sec: any): SoundTransform {
		const copy: SoundTransform = sec ? new sec.flash.media.SoundTransform() : new SoundTransform();
		if (source) {
			copy._vol = source._vol;
			copy._ll = source._ll;
			copy._lr = source._lr;
			copy._rl = source._rl;
			copy._rr = source._rr;
		}
		return copy;
	}

	public static _volume(source: SoundTransform): number {
		const v = source ? +source._vol : 1;
		return v > 0 ? v : 0;
	}

	public static _gains(source: SoundTransform, volume: number = 1): number[] {
		if (!source)
			return [volume, 0, 0, volume];
		return [source._ll, source._lr, source._rl, source._rr].map(v => isFinite(v) ? v * volume : 0);
	}
}
