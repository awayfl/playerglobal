# VP6 / VP6A WebAssembly decoder

Self-contained On2 VP6 decoder for AwayFL, built from Ruffle's `nihav-vp6` (MIT).

- `rust/`: Rust sources, C ABI wrapper (`src/lib.rs`) and vendored nihav crates (`vendor/`).
- `vp6.wasm`: built module, loaded lazily by `VP6Wasm.ts` the first time VP6 video is decoded.
- `build.sh`: rebuilds `vp6.wasm`.
- `LICENSE-nihav-vp6`: MIT licence of the nihav-vp6 code.

The TypeScript VP6 decoder in `@awayfl/swf-loader` stays as the fallback when the WASM cannot load,
and decodes while the WASM is still loading.
