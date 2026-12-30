#!/bin/sh
# Builds vp6.wasm from the Rust sources in rust/ (needs Rust with the wasm32-unknown-unknown target and wasm-opt)
set -e
cd "$(dirname "$0")"
cargo build --release --target wasm32-unknown-unknown --manifest-path rust/Cargo.toml --target-dir rust/target
wasm-opt -Oz --converge --strip-debug --strip-producers rust/target/wasm32-unknown-unknown/release/vp6_wasm.wasm -o vp6.wasm
rm -rf rust/target
ls -l vp6.wasm
