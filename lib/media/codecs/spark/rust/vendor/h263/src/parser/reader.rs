//! Internal reader adapter for reading H.263 bitstreams.
// AwayFL patch (upstream e57fb0d): the bit reader reads the packet slice directly through a 64-bit bit cache

use crate::error::{Error, Result};
use crate::parser::vlc::{Entry, Table};
use crate::traits::BitReadable;
use crate::types::HalfPel;
use std::io::{Error as IoError, ErrorKind};

fn from_u64<T: BitReadable>(v: u64, bits: u32) -> T {
    let mut accum = T::zero();
    let mut b = bits;
    while b > 0 {
        let take = if b > 8 { 8 } else { b };
        b -= take;
        accum = (accum.checked_shl(take).unwrap_or_else(T::zero)) | (((v >> b) & 0xff) as u8).into();
    }
    accum
}

fn eof() -> Error {
    Error::UnhandledIoError(IoError::from(ErrorKind::UnexpectedEof))
}

/// A reader that allows decoding an H.263 compliant bitstream.
///
/// This reader implements an internal buffer that can be read from as a series
/// of bits into a number of possible types.
pub struct H263Reader<'a> {
    /// The data source to read bits from.
    source: &'a [u8],

    /// How many bits of the buffer have already been read.
    ///
    /// If this value modulo eight is nonzero, then reads out of the internal
    /// buffer must read
    bits_read: usize,
    // Next up to 56 bits, MSB first, valid bits in cache_len
    cache: u64,
    cache_len: u32,
    // Byte index of the next byte not yet in the cache
    next_byte: usize,
}

impl<'a> H263Reader<'a> {
    /// Wrap a source file in a reader.
    pub fn from_source(source: &'a [u8]) -> Self {
        Self {
            source,
            bits_read: 0,
            cache: 0,
            cache_len: 0,
            next_byte: 0,
        }
    }

    #[inline(always)]
    fn refill(&mut self) {
        let data = self.source;
        while self.cache_len <= 56 && self.next_byte < data.len() {
            self.cache |= (data[self.next_byte] as u64) << (56 - self.cache_len);
            self.cache_len += 8;
            self.next_byte += 1;
        }
    }

    pub fn peek_bits<T: BitReadable>(&mut self, bits_needed: u32) -> Result<T> {
        if (T::zero().checked_shl(bits_needed.saturating_sub(1))).is_none() {
            return Err(Error::InternalDecoderError);
        }
        if bits_needed == 0 {
            return Ok(T::zero());
        }
        if self.cache_len < bits_needed {
            self.refill();
            if self.cache_len < bits_needed {
                return Err(eof());
            }
        }
        let v = if bits_needed == 64 { self.cache } else { self.cache >> (64 - bits_needed) };
        Ok(from_u64::<T>(v, bits_needed))
    }

    pub fn skip_bits(&mut self, bits_to_skip: u32) -> Result<()> {
        if self.cache_len < bits_to_skip {
            self.refill();
            if self.cache_len < bits_to_skip {
                return Err(eof());
            }
        }
        self.cache <<= bits_to_skip;
        self.cache_len -= bits_to_skip;
        self.bits_read += bits_to_skip as usize;
        Ok(())
    }

    pub fn read_bits<T: BitReadable>(&mut self, bits_needed: u32) -> Result<T> {
        let r = self.peek_bits(bits_needed)?;
        self.skip_bits(bits_needed)?;
        Ok(r)
    }

    pub fn peek_signed_bits<T: BitReadable>(&mut self, bits_needed: u32) -> Result<T> {
        let val = self.peek_bits(bits_needed)?;
        let sign_bit: T = val >> (bits_needed - 1);
        if !sign_bit.is_zero() {
            let sign_extension = (!T::zero()).checked_shl(bits_needed);
            Ok(val | sign_extension.unwrap_or_else(T::zero))
        } else {
            Ok(val)
        }
    }

    pub fn read_signed_bits<T: BitReadable>(&mut self, bits_needed: u32) -> Result<T> {
        let r = self.peek_signed_bits(bits_needed)?;
        self.skip_bits(bits_needed)?;
        Ok(r)
    }

    pub fn read_u8(&mut self) -> Result<u8> {
        self.read_bits(8)
    }

    fn realignment_bits(&self) -> u32 {
        (8 - (self.bits_read % 8) as u32) % 8
    }

    /// Recognize a start code in the bitstream.
    ///
    /// H.263 start codes are particularly annoying because they are optionally
    /// aligned: encoders are free to insert up to eight bits of stuffing in
    /// order to achieve byte alignment. This function recognizes a start code
    /// up to eight bits ahead, taking specific care to ensure that the amount
    /// of stuffing bits present before the start code does not exceed the
    /// number of bits necessary to realign the bitstream to the next byte
    /// boundary.
    ///
    /// If the start code is recognized, then this function returns the number
    /// of bits ahead it is, not including the code itself. Otherwise, it
    /// returns `None`. The number of bits skipped is not allowed to exceed the
    /// number of bits necessary to achieve byte alignment.
    ///
    /// The `in_error` flag specifically requests that we drop the alignment
    /// and distance requirement. This is intended for resynchronizing the
    /// reader to the next start code in a partially corrupted bitstream. If
    /// signalled, then we will never yield `None`; instead, we will exhaust
    /// the entire bitstream looking for the next valid start code. Please note
    /// that in this case, it is undefined whether or not the start code is a
    /// picture or GOB start code.
    pub fn recognize_start_code(&mut self, in_error: bool) -> Result<Option<u32>> {
        self.with_lookahead(|reader| {
            let max_skip_bits = reader.realignment_bits();
            let mut skip_bits = 0;
            let mut maybe_code: u32 = reader.peek_bits(17)?;

            while maybe_code != 1 {
                if !in_error && skip_bits > max_skip_bits {
                    return Ok(None);
                }

                reader.skip_bits(1)?;
                skip_bits += 1;
                maybe_code = reader.peek_bits(17)?;
            }

            Ok(Some(skip_bits))
        })
    }

    /// Read a variable-length code.
    ///
    /// The table consists of a list of `Entry`s. All `Fork`s in the table must
    /// have valid indicies and all links in the table must form a directed
    /// acyclic graph.
    ///
    /// This function yields `Error::InternalDecoderError` in the event that
    /// the given table is invalid, as well as all other unhandled I/O errors.
    /// In the event that an error is returned, the position of the bitstream
    /// is undefined. This is in contrast to fixed-length read functions which
    /// consistently leave the bitstream in the same position if enough bits
    /// for the type could not be read.
    pub fn read_vlc<T: Clone>(&mut self, table: &Table<T>) -> Result<T> {
        let mut index = 0;

        Ok(loop {
            match table.get(index) {
                Some(Entry::End(t)) => break t.clone(),
                Some(Entry::Fork(zero, one)) => {
                    let next_bit: u8 = self.read_bits(1)?;

                    if next_bit == 0 {
                        index = *zero;
                    } else {
                        index = *one;
                    }
                }
                None => return Err(Error::InternalDecoderError),
            }
        })
    }

    /// Read an unrestricted motion vector.
    ///
    /// The bit format of an unrestricted motion vector is specified in H.263
    /// (01/2005) table D.3/H.263.
    ///
    /// UMVs with a magnitude of 4096 or larger will result in a decode error.
    pub fn read_umv(&mut self) -> Result<HalfPel> {
        let start: u8 = self.read_bits(1)?;

        if start == 1 {
            return Ok(HalfPel::from_unit(0));
        }

        let mut mantissa = 0;
        let mut bulk = 1;

        while bulk < 4096 {
            match self.read_bits(2)? {
                0b00 => return Ok(HalfPel::from_unit(mantissa + bulk)),
                0b10 => return Ok(HalfPel::from_unit(-(mantissa + bulk))),
                0b01 => {
                    mantissa <<= 1;
                }
                0b11 => {
                    mantissa = (mantissa << 1) | 1;
                }
                _ => return Err(Error::InternalDecoderError),
            }
            bulk <<= 1;
        }

        Err(Error::InvalidMvd)
    }

    /// Yield a checkpoint value that can be used to abort a complex read
    /// operation.
    ///
    /// In the event that a read operation fails, the prior state of the
    /// internal buffer may be restored using the returned checkpoint.
    ///
    /// This is not an arbitrary seek mechanism: checkpoints are only valid
    /// for as long as the internal buffer retains the same amount of data, or
    /// more.
    fn checkpoint(&self) -> usize {
        self.bits_read
    }

    fn seek_bits(&mut self, pos: usize) {
        self.bits_read = pos;
        self.cache = 0;
        self.cache_len = 0;
        self.next_byte = pos >> 3;
        let skip = (pos & 7) as u32;
        if skip != 0 {
            // drop the already consumed bits of the current byte
            self.refill();
            if self.cache_len >= skip {
                self.cache <<= skip;
                self.cache_len -= skip;
            }
        }
    }

    /// Restore a previously-created checkpoint.
    ///
    /// Upon restoring a checkpoint, all bits read from this reader after the
    /// creation of the checkpoint will be readable again.
    ///
    /// Checkpoints handed to this function must be valid. Specifically, the
    /// internal buffer must not have been cleared (e.g. via `commit`) between
    /// the creation and use of this checkpoint.
    fn rollback(&mut self, checkpoint: usize) -> Result<()> {
        if checkpoint > (self.source.len() * 8) {
            return Err(Error::InternalDecoderError);
        }

        self.seek_bits(checkpoint);

        Ok(())
    }

    /// Invalidate any previous checkpoints and discard the internal buffer.
    ///
    /// This should only be called once all of the data necessary to represent
    /// a user-facing object has been read. All existing checkpoints will be
    /// invalidated.
    pub fn commit(&mut self) {
        // nothing to discard
    }

    /// Run some struct-parsing code in such a way that it will not advance the
    /// bitstream position unless it successfully parses a value.
    ///
    /// Closures passed to this function must yield a `Result`. The buffer
    /// position will not be modified if the function yields an `Err`.
    ///
    /// TODO: This function does not discard successfully parsed buffer data
    /// via `commit` due to the lack of safety tracking on checkpoints. This
    /// function should be reentrant.
    pub fn with_transaction<F, T>(&mut self, f: F) -> Result<T>
    where
        F: FnOnce(&mut Self) -> Result<T>,
    {
        let checkpoint = self.checkpoint();

        let result = f(self);

        if result.is_err() {
            self.rollback(checkpoint)?;
        }

        result
    }

    /// Run some struct-parsing code in such a way that it will not advance the
    /// bitstream position unless it successfully parses a value.
    ///
    /// Closures passed to this function must yield an `Option`, wrapped in a
    /// `Result`. The buffer position will not be modified if the function
    /// yields `Err` or `None`. Use `None` to signal that the desired data does
    /// not exist in the bitstream. The intended usage of this function is to
    /// allow parsing data that may be one of multiple types; ergo, in this
    /// case a `None` value means "try some other type".
    ///
    /// TODO: This function does not discard successfully parsed buffer data
    /// via `commit` due to the lack of safety tracking on checkpoints. This
    /// function should be reentrant.
    pub fn with_transaction_union<F, T>(&mut self, f: F) -> Result<Option<T>>
    where
        F: FnOnce(&mut Self) -> Result<Option<T>>,
    {
        let checkpoint = self.checkpoint();

        let result = f(self);

        match &result {
            Ok(None) | Err(_) => self.rollback(checkpoint)?,
            _ => {}
        };

        result
    }

    /// Run some struct-parsing code in such a way that it will not advance the
    /// bitstream position, ever.
    ///
    /// Closures passed to this function must yield a `Result`. This is only to
    /// allow signalling rollback failure; the bitstream position will never be
    /// modified.
    ///
    /// TODO: This function does not discard successfully parsed buffer data
    /// via `commit` due to the lack of safety tracking on checkpoints. This
    /// function should be reentrant.
    pub fn with_lookahead<F, T>(&mut self, f: F) -> Result<T>
    where
        F: FnOnce(&mut Self) -> Result<T>,
    {
        let checkpoint = self.checkpoint();

        let result = f(self);

        self.rollback(checkpoint)?;

        result
    }
}

#[cfg(test)]
mod tests {
    use crate::parser::reader::H263Reader;

    #[test]
    fn read_unaligned_bits() {
        let data = [0xFF, 0x72, 0x1C, 0x1F];
        let mut reader = H263Reader::from_source(&data[..]);

        assert_eq!(0x07, reader.read_bits(3).unwrap());
        assert_eq!(0x3E, reader.read_bits(6).unwrap());
        assert_eq!(0x721C1F, reader.read_bits(23).unwrap());
        reader.read_bits::<u8>(1).unwrap_err();
    }

    #[test]
    fn read_signed_bits_with_coercion() {
        let data = [0xFF, 0x40, 0x72, 0x1C, 0x1F];
        let mut reader = H263Reader::from_source(&data[..]);

        assert_eq!(-1, reader.read_signed_bits::<u8>(3).unwrap() as i8);
        assert_eq!(-2, reader.read_signed_bits::<u8>(6).unwrap() as i8);
        assert_eq!(-0x80, reader.read_signed_bits::<u8>(8).unwrap() as i8);
        assert_eq!(-0xDE3E1, reader.read_signed_bits::<u32>(23).unwrap() as i32);
        reader.read_bits::<u8>(1).unwrap_err();
    }

    #[test]
    fn read_signed_bits_directly() {
        let data = [0xFF, 0x40, 0x72, 0x1C, 0x1F];
        let mut reader = H263Reader::from_source(&data[..]);

        assert_eq!(-1, reader.read_signed_bits::<i16>(3).unwrap());
        assert_eq!(-2, reader.read_signed_bits::<i16>(6).unwrap());
        assert_eq!(-0x80, reader.read_signed_bits::<i16>(8).unwrap());
        assert_eq!(-0xDE3E1, reader.read_signed_bits::<i32>(23).unwrap());
        reader.read_bits::<u8>(1).unwrap_err();
    }

    #[test]
    fn peek_bits() {
        let data = [0xFF, 0x72, 0x1C, 0x1F];
        let mut reader = H263Reader::from_source(&data[..]);

        assert_eq!(0x07, reader.peek_bits(3).unwrap());
        assert_eq!(0x3F, reader.peek_bits(6).unwrap());
        assert_eq!(0x7FB90E, reader.peek_bits(23).unwrap());
        reader.peek_bits::<u64>(64).unwrap_err();
    }

    #[test]
    fn read_u8() {
        let data = [0xFE, 0x73, 0xF3];
        let mut reader = H263Reader::from_source(&data[..]);

        assert_eq!(0xFE, reader.read_u8().unwrap());
        assert_eq!(0x73, reader.read_u8().unwrap());
        assert_eq!(0xF3, reader.read_u8().unwrap());
    }

    #[test]
    fn read_u8_unaligned() {
        let data = [0xFE, 0x73, 0xF3];
        let mut reader = H263Reader::from_source(&data[..]);

        reader.skip_bits(2).unwrap();

        assert_eq!(0xF9, reader.read_u8().unwrap());
        assert_eq!(0xCF, reader.read_u8().unwrap());
        reader.read_u8().unwrap_err();
    }

    #[test]
    fn read_u16() {
        let data = [0xFE, 0x73, 0x50, 0xF3];
        let mut reader = H263Reader::from_source(&data[..]);

        assert_eq!(0xFE73, reader.read_bits::<u16>(16).unwrap());
        assert_eq!(0x50F3, reader.read_bits::<u16>(16).unwrap());
    }

    #[test]
    fn read_u32() {
        let data = [0xFE, 0x73, 0x50, 0xF3];
        let mut reader = H263Reader::from_source(&data[..]);

        assert_eq!(0xFE7350F3, reader.read_bits::<u32>(32).unwrap());
    }

    #[test]
    fn aligned_start_code() {
        let data = [0x00, 0x00, 0x80, 0x00];
        let mut reader = H263Reader::from_source(&data[..]);

        assert_eq!(Some(0), reader.recognize_start_code(false).unwrap());
    }

    #[test]
    fn stuffed_start_code() {
        let data = [0x00, 0x00, 0x08, 0x00];
        let mut reader = H263Reader::from_source(&data[..]);

        assert_eq!(None, reader.recognize_start_code(false).unwrap());

        reader.skip_bits(1).unwrap();

        assert_eq!(Some(3), reader.recognize_start_code(false).unwrap());
    }

    #[test]
    fn resynchronize_to_start_code() {
        let data = [0x13, 0x80, 0x00, 0x40, 0x00];
        let mut reader = H263Reader::from_source(&data[..]);

        assert_eq!(Some(9), reader.recognize_start_code(true).unwrap());
    }
}
