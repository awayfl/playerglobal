// Minimal AMF0 reader for FLV script data
export class AMFDate {
	public time: number;
	constructor(time: number) { this.time = time; }
}

export class AMF0Reader {
	private view: DataView;
	private refs: any[] = [];
	public pos: number = 0;
	public data: Uint8Array;

	constructor(data: Uint8Array) {
		this.data = data;
		this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
	}

	public get available(): boolean {
		return this.pos < this.data.length;
	}

	private u16(): number {
		const v = this.view.getUint16(this.pos);
		this.pos += 2;
		return v;
	}

	private u32(): number {
		const v = this.view.getUint32(this.pos);
		this.pos += 4;
		return v;
	}

	private f64(): number {
		const v = this.view.getFloat64(this.pos);
		this.pos += 8;
		return v;
	}

	private str(n: number): string {
		if (this.pos + n > this.data.length)
			throw new Error('AMF0 overflow');
		const bytes = this.data.subarray(this.pos, this.pos + n);
		this.pos += n;
		if (typeof TextDecoder !== 'undefined')
			return new TextDecoder().decode(bytes);
		let s = '';
		for (let i = 0; i < n; i++)
			s += '%' + (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
		return decodeURIComponent(s);
	}

	private props(o: any): any {
		while (this.available) {
			const n = this.u16();
			if (n === 0 && this.data[this.pos] === 9) {
				this.pos++;
				break;
			}
			const key = this.str(n);
			o[key] = this.read();
		}
		return o;
	}

	public read(): any {
		const type = this.data[this.pos++];
		let o: any;
		switch (type) {
			case 0: return this.f64();
			case 1: return !!this.data[this.pos++];
			case 2: return this.str(this.u16());
			case 3:
				this.refs.push(o = {});
				return this.props(o);
			case 5: return null;
			case 6: return undefined;
			case 7: return this.refs[this.u16()];
			case 8:
				// ECMA arrays become plain objects in Flash
				this.pos += 4;
				this.refs.push(o = {});
				return this.props(o);
			case 10: {
				const n = this.u32();
				if (n > this.data.length)
					throw new Error('AMF0 overflow');
				this.refs.push(o = []);
				for (let i = 0; i < n; i++)
					o.push(this.read());
				return o;
			}
			case 11:
				o = new AMFDate(this.f64());
				this.pos += 2;
				this.refs.push(o);
				return o;
			case 12:
			case 15: return this.str(this.u32());
			case 16:
				this.str(this.u16());
				this.refs.push(o = {});
				return this.props(o);
			default:
				throw new Error('Unsupported AMF0 type ' + type);
		}
	}
}
