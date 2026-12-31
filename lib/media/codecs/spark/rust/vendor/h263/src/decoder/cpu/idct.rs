//! Inverse discrete cosine transform
// AwayFL patch (upstream e57fb0d): the IDCT uses f64 with accurate cosines, matching the former TypeScript decoder

// TODO: Restore this when f32::cos is a const fn.
/*
use std::f32::consts::{FRAC_1_SQRT_2, PI};

/// The 1D basis function of the H.263 IDCT.
///
/// `freq` is the frequency of the component
/// `x` is the point at which the cosine is to be computed
const fn basis(freq: i32, x: i32) -> f32 {
    f32::cos(PI * ((x as f32 + 0.5) / 8.0) * freq as f32)
}

/// Lookup table for `basis`.
///
/// The outer parameter represents all valid `spatial` inputs, while the
/// inner represents all valid `freq` inputs.
/// Already includes the former CUV_TABLE factors.
const BASIS_TABLE: [[f32; 8]; 8] = [
    [basis(0, 0) * FRAC_1_SQRT_2, basis(0, 1) * FRAC_1_SQRT_2, basis(0, 2) * FRAC_1_SQRT_2, basis(0, 3) * FRAC_1_SQRT_2, basis(0, 4) * FRAC_1_SQRT_2, basis(0, 5) * FRAC_1_SQRT_2, basis(0, 6) * FRAC_1_SQRT_2, basis(0, 7) * FRAC_1_SQRT_2],
    [basis(1, 0), basis(1, 1), basis(1, 2), basis(1, 3), basis(1, 4), basis(1, 5), basis(1, 6), basis(1, 7)],
    [basis(2, 0), basis(2, 1), basis(2, 2), basis(2, 3), basis(2, 4), basis(2, 5), basis(2, 6), basis(2, 7)],
    [basis(3, 0), basis(3, 1), basis(3, 2), basis(3, 3), basis(3, 4), basis(3, 5), basis(3, 6), basis(3, 7)],
    [basis(4, 0), basis(4, 1), basis(4, 2), basis(4, 3), basis(4, 4), basis(4, 5), basis(4, 6), basis(4, 7)],
    [basis(5, 0), basis(5, 1), basis(5, 2), basis(5, 3), basis(5, 4), basis(5, 5), basis(5, 6), basis(5, 7)],
    [basis(6, 0), basis(6, 1), basis(6, 2), basis(6, 3), basis(6, 4), basis(6, 5), basis(6, 6), basis(6, 7)],
    [basis(7, 0), basis(7, 1), basis(7, 2), basis(7, 3), basis(7, 4), basis(7, 5), basis(7, 6), basis(7, 7)],
];
*/

use crate::types::DecodedDctBlock;

// This is the precomputed version of the table above
#[rustfmt::skip]
#[allow(clippy::approx_constant)]
const BASIS_TABLE: [[f64; 8]; 8] = [
    [ 0.7071067811865475, 0.7071067811865475, 0.7071067811865475, 0.7071067811865475, 0.7071067811865475, 0.7071067811865475, 0.7071067811865475, 0.7071067811865475, ],
    [ 0.9807852804032304, 0.8314696123025452, 0.5555702330196023, 0.19509032201612833, -0.1950903220161282, -0.555570233019602, -0.8314696123025453, -0.9807852804032304, ],
    [ 0.9238795325112867, 0.38268343236508984, -0.3826834323650897, -0.9238795325112867, -0.9238795325112868, -0.38268343236509034, 0.38268343236509, 0.9238795325112865, ],
    [ 0.8314696123025452, -0.1950903220161282, -0.9807852804032304, -0.5555702330196022, 0.5555702330196018, 0.9807852804032307, 0.19509032201612792, -0.8314696123025442, ],
    [ 0.7071067811865476, -0.7071067811865475, -0.7071067811865477, 0.7071067811865474, 0.7071067811865477, -0.7071067811865467, -0.7071067811865471, 0.7071067811865466, ],
    [ 0.5555702330196023, -0.9807852804032304, 0.1950903220161283, 0.8314696123025455, -0.8314696123025451, -0.19509032201612977, 0.9807852804032303, -0.5555702330196015, ],
    [ 0.38268343236508984, -0.9238795325112868, 0.9238795325112865, -0.3826834323650899, -0.38268343236509056, 0.9238795325112874, -0.9238795325112871, 0.3826834323650863, ],
    [ 0.19509032201612833, -0.5555702330196022, 0.8314696123025455, -0.9807852804032307, 0.9807852804032304, -0.831469612302544, 0.5555702330196044, -0.19509032201612508, ],
];

/// Performs a one-dimensional IDCT on the input, using some lookup tables
/// for the scaling of the DC component, and for the cosine values to be used.
fn idct_1d<T: Copy + Into<f64>>(input: &[T; 8], output: &mut [f64; 8]) {
    *output = [0.0; 8];
    // Note that we could immediately return here if `*input == *output`
    // (if input is all zeroes, return all zeroes), but it didn't seem to
    // improve performance in practice - most likely because the majority
    // of the cases where this would occur is already covered by the
    // special `DecodedDctBlock` cases.
    for (i, out) in output.iter_mut().enumerate() {
        // Do your magic, autovectorizer! Thanks...
        for freq in 0..8 {
            *out += input[freq].into() * BASIS_TABLE[freq][i];
        }
    }
}

/// Given a list of reconstructed IDCT levels, transform it out of the
/// frequency domain.
///
/// The input of this function, `block_levels`, is an arbitrarily-sized block of
/// decompressed, dezigzagged transform coefficients in row-major (x + y*8)
/// order. It must have a width equal to `samples_per_line` and dimensions
/// divisible by 8.
///
/// The `output` of this IDCT is represented as an arbitrarily-sized list of
/// `u8`s, also in row-major order and formatted in the same way as
/// `block_levels`. If this is an INTER block and predicted pixel data already
/// exists from the motion compensation step, you should pre-initialize the
/// output array with the result of said step so that the IDCT and summation
/// step can happen simultaneously. Otherwise, you should provide an array of
/// zeroes.
pub fn idct_channel(
    block_levels: &[DecodedDctBlock],
    output: &mut [u8],
    blk_per_line: usize,
    output_samples_per_line: usize,
) {
    let output_height = output.len() / output_samples_per_line;
    let blk_height = block_levels.len() / blk_per_line;

    // Taking advantage of the separability of the 2D IDCT, and
    // decomposing it into two subsequent orthogonal series of 1D IDCTs.
    let mut idct_intermediate: [[f64; 8]; 8] = [[0.0; 8]; 8];
    let mut idct_output: [[f64; 8]; 8] = [[0.0; 8]; 8];

    for y_base in 0..blk_height {
        for x_base in 0..blk_per_line {
            let block_id = x_base + (y_base * blk_per_line);
            if block_id >= block_levels.len() {
                continue;
            }

            // It appears that sometimes there are blocks encoded that are entirely outside the frame bounds, so
            // `x_base * 8` (and `y_base * 8`) can be greater than `output_samples_per_line` (and `output_height`),
            // hence the need for signed subtraction.
            let xs = (output_samples_per_line as isize - x_base as isize * 8).clamp(0, 8) as usize;
            let ys = (output_height as isize - y_base as isize * 8).clamp(0, 8) as usize;

            match &block_levels[block_id] {
                DecodedDctBlock::Zero => {
                    // Nothing to do here, this block contributes nothing to the output.
                }
                DecodedDctBlock::Dc(dc) => {
                    let dc = *dc as f64;
                    // This is a DC block, so we can skip the IDCT entirely, and just use the
                    // DC coefficient. Note the additional 0.5 factor here compared to the
                    // `Full` case: this is `BASIS_TABLE[0][0] * BASIS_TABLE[0][0]`, and is
                    // needed because the 1D IDCTs in both dimensions would apply the `1/sqrt(2)`
                    // scaling twice, which we have to do here manually.
                    let clipped_idct =
                        ((dc * 0.5 / 4.0 + dc.signum() * 0.5) as i16).clamp(-256, 255);

                    for y_offset in 0..ys {
                        for x_offset in 0..xs {
                            let x = x_base * 8 + x_offset;
                            let y = y_base * 8 + y_offset;

                            let mocomp_pixel = output[x + (y * output_samples_per_line)] as i16;

                            output[x + (y * output_samples_per_line)] =
                                (clipped_idct + mocomp_pixel).clamp(0, 255) as u8;
                        }
                    }
                }
                DecodedDctBlock::Horiz(first_row) => {
                    idct_1d(first_row, &mut idct_intermediate[0]);

                    for y_offset in 0..ys {
                        for (x_offset, idct) in idct_intermediate[0].iter().take(xs).enumerate() {
                            let x = x_base * 8 + x_offset;
                            let y = y_base * 8 + y_offset;

                            let clipped_idct =
                                ((idct * BASIS_TABLE[0][0] / 4.0 + idct.signum() * 0.5) as i16)
                                    .clamp(-256, 255);
                            let mocomp_pixel = output[x + (y * output_samples_per_line)] as i16;

                            output[x + (y * output_samples_per_line)] =
                                (clipped_idct + mocomp_pixel).clamp(0, 255) as u8;
                        }
                    }
                }
                DecodedDctBlock::Vert(first_col) => {
                    idct_1d(first_col, &mut idct_intermediate[0]);

                    for (y_offset, idct) in idct_intermediate[0].iter().take(ys).enumerate() {
                        for x_offset in 0..xs {
                            let x = x_base * 8 + x_offset;
                            let y = y_base * 8 + y_offset;

                            let clipped_idct =
                                ((idct * BASIS_TABLE[0][0] / 4.0 + idct.signum() * 0.5) as i16)
                                    .clamp(-256, 255);
                            let mocomp_pixel = output[x + (y * output_samples_per_line)] as i16;

                            output[x + (y * output_samples_per_line)] =
                                (clipped_idct + mocomp_pixel).clamp(0, 255) as u8;
                        }
                    }
                }
                DecodedDctBlock::Full(block_data) => {
                    for row in 0..8 {
                        idct_1d(&block_data[row], &mut idct_output[row]);
                        for (i, interim_row) in idct_intermediate.iter_mut().enumerate() {
                            // There is a transposition here!
                            interim_row[row] = idct_output[row][i];
                        }
                    }

                    for row in 0..8 {
                        idct_1d(&idct_intermediate[row], &mut idct_output[row]);
                    }

                    // The swapped use of `x_offset` and `y_offset` loops is to undo the above transposition.
                    for (x_offset, idct_row) in idct_output.iter().take(xs).enumerate() {
                        for (y_offset, idct) in idct_row.iter().take(ys).enumerate() {
                            let x = x_base * 8 + x_offset;
                            let y = y_base * 8 + y_offset;

                            let clipped_idct =
                                ((idct / 4.0 + idct.signum() * 0.5) as i16).clamp(-256, 255);
                            let mocomp_pixel = output[x + (y * output_samples_per_line)] as i16;

                            output[x + (y * output_samples_per_line)] =
                                (clipped_idct + mocomp_pixel).clamp(0, 255) as u8;
                        }
                    }
                }
            }
        }
    }
}
