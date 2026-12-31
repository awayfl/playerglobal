// C ABI wrapper around the NihAV VP6 decoder (Ruffle's nihav-vp6, MIT)
use nihav_core::codecs::{NABufferType, NADecoderSupport, NAVideoInfo, YUV420_FORMAT};
use nihav_duck::codecs::vp6::{VP56Decoder, VP56Parser, VP6BR};
use nihav_duck::codecs::vpcommon::{BoolCoder, VP_YUVA420_FORMAT};

pub struct VP6 {
    dec: VP56Decoder,
    br: VP6BR,
    supp: NADecoderSupport,
    frame: Option<NABufferType>,
    alpha: bool,
    init: bool,
    mb_w: usize,
    mb_h: usize,
    width: usize,
    height: usize,
    rgba: Vec<u8>,
}

#[no_mangle]
pub extern "C" fn vp6_alloc(len: usize) -> *mut u8 {
    let mut v = Vec::<u8>::with_capacity(len.max(1));
    let p = v.as_mut_ptr();
    std::mem::forget(v);
    p
}

#[no_mangle]
pub unsafe extern "C" fn vp6_dealloc(p: *mut u8, len: usize) {
    drop(Vec::from_raw_parts(p, 0, len.max(1)));
}

#[no_mangle]
pub extern "C" fn vp6_new(alpha: u32, width: u32, height: u32) -> *mut VP6 {
    Box::into_raw(Box::new(VP6 {
        dec: VP56Decoder::new(6, alpha != 0, true),
        br: VP6BR::new(),
        supp: NADecoderSupport::new(),
        frame: None,
        alpha: alpha != 0,
        init: false,
        mb_w: 0,
        mb_h: 0,
        width: width as usize,
        height: height as usize,
        rgba: Vec::new(),
    }))
}

#[no_mangle]
pub unsafe extern "C" fn vp6_free(s: *mut VP6) {
    drop(Box::from_raw(s));
}

impl VP6 {
    // init() sizes the DC prediction buffers, so it needs the encoded frame size from the header
    fn init_from_header(&mut self, src: &[u8]) -> bool {
        let data = if self.alpha {
            if src.len() < 7 { return false; }
            &src[3..]
        } else {
            src
        };
        let mut bc = match BoolCoder::new(data) {
            Ok(bc) => bc,
            Err(_) => return false,
        };
        // Use a scratch parser so the decoder's own header state is untouched
        let hdr = match VP6BR::new().parse_header(&mut bc) {
            Ok(h) => h,
            Err(_) => return false,
        };
        let mb_w = hdr.mb_w as usize;
        let mb_h = hdr.mb_h as usize;
        if mb_w == 0 || mb_h == 0 {
            return self.init;
        }
        if self.init && mb_w == self.mb_w && mb_h == self.mb_h {
            return true;
        }
        let fmt = if self.alpha { VP_YUVA420_FORMAT } else { YUV420_FORMAT };
        if self.init {
            // Size changed: start a fresh decoder
            self.dec = VP56Decoder::new(6, self.alpha, true);
            self.supp = NADecoderSupport::new();
            self.frame = None;
        }
        if self.dec.init(&mut self.supp, NAVideoInfo::new(mb_w * 16, mb_h * 16, false, fmt)).is_err() {
            return false;
        }
        self.init = true;
        self.mb_w = mb_w;
        self.mb_h = mb_h;
        true
    }
}

// Decodes one packet; returns 1 on success
#[no_mangle]
pub unsafe extern "C" fn vp6_decode(s: *mut VP6, data: *const u8, len: usize) -> u32 {
    let s = &mut *s;
    let src = std::slice::from_raw_parts(data, len);
    if len <= if s.alpha { 3 } else { 0 } {
        return if s.frame.is_some() { 1 } else { 0 };
    }
    if !s.init_from_header(src) {
        return 0;
    }
    // Drop the previous frame first so its pool buffer can be reused
    s.frame = None;
    match s.dec.decode_frame(&mut s.supp, src, &mut s.br) {
        Ok((buf, _)) => s.frame = Some(buf),
        Err(_) => return 0,
    }
    let vb = s.frame.as_ref().unwrap().get_vbuf().unwrap();
    let stride = vb.get_stride(0);
    let rows = vb.get_dimensions(0).1;
    if s.width == 0 || s.width > stride { s.width = stride; }
    if s.height == 0 || s.height > rows { s.height = rows; }
    1
}

#[no_mangle]
pub unsafe extern "C" fn vp6_width(s: *mut VP6) -> u32 {
    (*s).width as u32
}

#[no_mangle]
pub unsafe extern "C" fn vp6_height(s: *mut VP6) -> u32 {
    (*s).height as u32
}

// Round half to even, like storing into a Uint8ClampedArray
fn clamp_round(v: f64) -> u8 {
    let f = v.floor();
    let d = v - f;
    let n = if d > 0.5 || (d == 0.5 && (f as i32) & 1 == 1) { f + 1.0 } else { f };
    if n < 0.0 { 0 } else if n > 255.0 { 255 } else { n as u8 }
}

fn clamp(v: i32) -> u8 {
    if v < 0 { 0 } else if v > 255 { 255 } else { v as u8 }
}

// BT.601 limited range to straight-alpha RGBA, same as the former TypeScript decoder
#[no_mangle]
pub unsafe extern "C" fn vp6_rgba(s: *mut VP6) -> *const u8 {
    let s = &mut *s;
    let vb = match &s.frame {
        Some(f) => f.get_vbuf().unwrap(),
        None => return s.rgba.as_ptr(),
    };
    let w = s.width;
    let h = s.height;
    s.rgba.resize(w * h * 4, 0);
    let stride = vb.get_stride(0);
    let cstride = vb.get_stride(1);
    let yo = vb.get_offset(0);
    let uo = vb.get_offset(1);
    let vo = vb.get_offset(2);
    let ao = vb.get_offset(3);
    let alpha = s.alpha && vb.get_num_components() > 3;
    let data = vb.get_data();
    let mut o = 0;
    for j in 0..h {
        let row = yo + j * stride;
        let crow = (j >> 1) * cstride;
        for i in 0..w {
            let c = crow + (i >> 1);
            let g = (data[row + i] as i32 - 16) * 76309 + 32768;
            let cb = data[uo + c] as i32 - 128;
            let cr = data[vo + c] as i32 - 128;
            let mut r = clamp((g + cr * 104597) >> 16);
            let mut gg = clamp((g - cr * 53279 - cb * 25675) >> 16);
            let mut b = clamp((g + cb * 132201) >> 16);
            let mut a = 255u8;
            if alpha {
                a = data[ao + j * stride + i];
                if a == 0 {
                    r = 0; gg = 0; b = 0;
                } else if a < 255 {
                    // Undo premultiplied alpha
                    let k = 255.0 / a as f64;
                    r = clamp_round(r as f64 * k);
                    gg = clamp_round(gg as f64 * k);
                    b = clamp_round(b as f64 * k);
                }
            }
            s.rgba[o] = r;
            s.rgba[o + 1] = gg;
            s.rgba[o + 2] = b;
            s.rgba[o + 3] = a;
            o += 4;
        }
    }
    s.rgba.as_ptr()
}

