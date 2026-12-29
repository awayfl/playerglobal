// Expand packed floats to RGBA, padding missing channels with (0, 0, 0, 1).
export function unpackToRGBA(src: Float64Array | Float32Array, out: Float32Array, count: number, channels: number): void {
	let sp = 0;
	let o = 0;
	const end = count * 4;
	if (channels === 3) {
		for (; o < end; o += 4, sp += 3) {
			out[o] = src[sp];
			out[o + 1] = src[sp + 1];
			out[o + 2] = src[sp + 2];
			out[o + 3] = 1;
		}
	} else if (channels === 4) {
		for (; o < end; o += 4) {
			out[o] = src[o];
			out[o + 1] = src[o + 1];
			out[o + 2] = src[o + 2];
			out[o + 3] = src[o + 3];
		}
	} else if (channels === 2) {
		for (; o < end; o += 4, sp += 2) {
			out[o] = src[sp];
			out[o + 1] = src[sp + 1];
			out[o + 2] = 0;
			out[o + 3] = 1;
		}
	} else {
		for (; o < end; o += 4) {
			out[o] = channels >= 1 ? src[sp++] : 0;
			out[o + 1] = channels >= 2 ? src[sp++] : 0;
			out[o + 2] = channels >= 3 ? src[sp++] : 0;
			out[o + 3] = channels >= 4 ? src[sp++] : 1;
		}
	}
}

// Pack RGBA floats into the target layout.
export function packFromRGBA(rgba: Float32Array, offset: number, dst: Float64Array | Float32Array, count: number, channels: number): void {
	let sp = offset;
	let dp = 0;
	const end = offset + count * 4;
	if (channels === 3) {
		for (; sp < end; sp += 4, dp += 3) {
			dst[dp] = rgba[sp];
			dst[dp + 1] = rgba[sp + 1];
			dst[dp + 2] = rgba[sp + 2];
		}
	} else if (channels === 4) {
		for (; sp < end; sp += 4, dp += 4) {
			dst[dp] = rgba[sp];
			dst[dp + 1] = rgba[sp + 1];
			dst[dp + 2] = rgba[sp + 2];
			dst[dp + 3] = rgba[sp + 3];
		}
	} else {
		for (; sp < end; sp += 4) {
			for (let c = 0; c < channels; c++) dst[dp++] = rgba[sp + c];
		}
	}
}
