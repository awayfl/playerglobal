use h263_rs::parser::H263Reader;
use h263_rs::{DecoderOption, H263State};

pub struct Spark {
    state: H263State,
    rgba: Vec<u8>,
    width: u32,
    height: u32,
    // RGBA is converted on demand, when the frame is read
    dirty: bool,
}

#[no_mangle]
pub extern "C" fn spark_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len);
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

#[no_mangle]
pub unsafe extern "C" fn spark_dealloc(p: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(p, 0, len));
}

#[no_mangle]
pub extern "C" fn spark_new() -> *mut Spark {
    Box::into_raw(Box::new(Spark {
        state: H263State::new(DecoderOption::SORENSON_SPARK_BITSTREAM),
        rgba: Vec::new(),
        width: 0,
        height: 0,
        dirty: false,
    }))
}

#[no_mangle]
pub unsafe extern "C" fn spark_free(s: *mut Spark) {
    drop(Box::from_raw(s));
}

#[no_mangle]
pub unsafe extern "C" fn spark_decode(s: *mut Spark, data: *const u8, len: usize) -> u32 {
    let s = &mut *s;
    // Decode straight from the input buffer in WASM memory
    let input = std::slice::from_raw_parts(data, len);
    let mut reader = H263Reader::from_source(input);
    if s.state.decode_next_picture(&mut reader).is_err() {
        return 0;
    }
    let pic = match s.state.get_last_picture() {
        Some(p) => p,
        None => return 0,
    };
    let (w, h) = match pic.format().into_width_and_height() {
        Some(d) => (d.0 as u32, d.1 as u32),
        None => return 0,
    };
    s.width = w;
    s.height = h;
    s.dirty = true;
    1
}

fn convert(s: &mut Spark) {
    if !s.dirty {
        return;
    }
    s.dirty = false;
    let pic = match s.state.get_last_picture() {
        Some(p) => p,
        None => return,
    };
    let w = s.width as usize;
    let h = s.height as usize;
    let ys = pic.luma_samples_per_row();
    let cs = pic.chroma_samples_per_row();
    let (y, u, v) = pic.as_yuv();
    s.rgba.resize(w * h * 4, 0);
    let mut o = 0;
    #[cfg(target_feature = "simd128")]
    let simd_w = w & !3;
    #[cfg(not(target_feature = "simd128"))]
    let simd_w = 0;
    for j in 0..h {
        let mut i = 0;
        #[cfg(target_feature = "simd128")]
        {
            while i < simd_w {
                unsafe { convert4(y, u, v, j * ys + i, (j >> 1) * cs + (i >> 1), s.rgba.as_mut_ptr().add(o)) };
                i += 4;
                o += 16;
            }
        }
        while i < w {
            let g = (y[j * ys + i] as i32 - 16) * 76309 + 32768;
            let cb = u[(j >> 1) * cs + (i >> 1)] as i32 - 128;
            let cr = v[(j >> 1) * cs + (i >> 1)] as i32 - 128;
            s.rgba[o] = clamp((g + cr * 104597) >> 16);
            s.rgba[o + 1] = clamp((g - cr * 53279 - cb * 25675) >> 16);
            s.rgba[o + 2] = clamp((g + cb * 132201) >> 16);
            s.rgba[o + 3] = 255;
            o += 4;
            i += 1;
        }
    }
    let _ = simd_w;
}

// Four pixels (two chroma samples) at a time, same integer math as the scalar loop
#[cfg(target_feature = "simd128")]
#[target_feature(enable = "simd128")]
unsafe fn convert4(y: &[u8], u: &[u8], v: &[u8], yi: usize, ci: usize, out: *mut u8) {
    use core::arch::wasm32::*;
    let yy = i32x4(y[yi] as i32, y[yi + 1] as i32, y[yi + 2] as i32, y[yi + 3] as i32);
    let cb = i32x4(u[ci] as i32, u[ci] as i32, u[ci + 1] as i32, u[ci + 1] as i32);
    let cr = i32x4(v[ci] as i32, v[ci] as i32, v[ci + 1] as i32, v[ci + 1] as i32);
    let g = i32x4_add(i32x4_mul(i32x4_sub(yy, i32x4_splat(16)), i32x4_splat(76309)), i32x4_splat(32768));
    let cb = i32x4_sub(cb, i32x4_splat(128));
    let cr = i32x4_sub(cr, i32x4_splat(128));
    let r = i32x4_shr(i32x4_add(g, i32x4_mul(cr, i32x4_splat(104597))), 16);
    let gg = i32x4_shr(i32x4_sub(i32x4_sub(g, i32x4_mul(cr, i32x4_splat(53279))), i32x4_mul(cb, i32x4_splat(25675))), 16);
    let b = i32x4_shr(i32x4_add(g, i32x4_mul(cb, i32x4_splat(132201))), 16);
    // Clamp to 0..255 and narrow to bytes
    let r16 = i16x8_narrow_i32x4(r, r);
    let g16 = i16x8_narrow_i32x4(gg, gg);
    let b16 = i16x8_narrow_i32x4(b, b);
    let rb = u8x16_narrow_i16x8(r16, b16);
    let gb = u8x16_narrow_i16x8(g16, g16);
    // rb = r0 r1 r2 r3 b0 b1 b2 b3 ..., gb = g0 g1 g2 g3 ...
    let rg = i8x16_shuffle::<0, 16, 1, 17, 2, 18, 3, 19, 0, 0, 0, 0, 0, 0, 0, 0>(rb, gb);
    let ba = i8x16_shuffle::<8, 16, 9, 17, 10, 18, 11, 19, 0, 0, 0, 0, 0, 0, 0, 0>(rb, u8x16_splat(255));
    let rgba = i8x16_shuffle::<0, 1, 16, 17, 2, 3, 18, 19, 4, 5, 20, 21, 6, 7, 22, 23>(rg, ba);
    v128_store(out as *mut v128, rgba);
}

fn clamp(v: i32) -> u8 {
    if v < 0 { 0 } else if v > 255 { 255 } else { v as u8 }
}

// Converts the last picture if needed and returns RGBA rows of spark_width pixels
#[no_mangle]
pub unsafe extern "C" fn spark_rgba(s: *mut Spark) -> *const u8 {
    let s = &mut *s;
    convert(s);
    s.rgba.as_ptr()
}

#[no_mangle]
pub unsafe extern "C" fn spark_width(s: *mut Spark) -> u32 {
    (*s).width
}

#[no_mangle]
pub unsafe extern "C" fn spark_height(s: *mut Spark) -> u32 {
    (*s).height
}
