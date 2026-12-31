# VP6 / VP6A WebAssembly decoder

Self-contained On2 VP6 decoder for AwayFL, built from Ruffle's `nihav-vp6` (MIT), vendored at `b412f20`.

- `rust/`: Rust sources, C ABI wrapper (`src/lib.rs`) and vendored nihav crates (`vendor/`).
- `vp6.wasm`: built module, loaded lazily through the shared loader in `../WasmCodec.ts` the first time VP6 video is decoded.
- `build.sh`: rebuilds `vp6.wasm`.
- `../WasmCodec.ts`: shared lazy WASM loader, URL resolver and replay history for the WASM codecs.
- `LICENSE-nihav-vp6`: MIT licence of the nihav-vp6 code.

Local patch against upstream `nihav-vp6` `b412f20`, in `rust/vendor/nihav-duck/src/codecs/vp6.rs`:
advanced-profile motion compensation now honours the bitstream bicubic flag when `autosel_pm` is
false (and resets it when `autosel_pm` is true), and offsets the variance window by the fractional
MV bits (`msx > sx`, `msy > sy`) instead of the MV sign. Both match FFmpeg and the former TypeScript decoder.

VP6 decoding is WASM-only. While the WASM loads, packets since the last keyframe are queued and
replayed once it is ready. If the WASM cannot load, VP6 video is not decoded.
