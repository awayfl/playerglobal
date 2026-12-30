use h263_rs::parser::H263Reader;
use h263_rs::{DecoderOption, H263State};
use std::io::Cursor;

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
    let mut reader = H263Reader::from_source(Cursor::new(input));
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
    for j in 0..h {
        for i in 0..w {
            let g = (y[j * ys + i] as i32 - 16) * 76309 + 32768;
            let cb = u[(j >> 1) * cs + (i >> 1)] as i32 - 128;
            let cr = v[(j >> 1) * cs + (i >> 1)] as i32 - 128;
            s.rgba[o] = clamp((g + cr * 104597) >> 16);
            s.rgba[o + 1] = clamp((g - cr * 53279 - cb * 25675) >> 16);
            s.rgba[o + 2] = clamp((g + cb * 132201) >> 16);
            s.rgba[o + 3] = 255;
            o += 4;
        }
    }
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
