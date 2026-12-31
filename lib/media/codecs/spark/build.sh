#!/bin/sh
# Builds spark.wasm from the Rust sources in rust/ (needs Rust with the wasm32-unknown-unknown target and wasm-opt)
set -e
cd "$(dirname "$0")"
# Strip local paths so the binary is the same wherever it is built
# SIMD colour conversion; browsers without SIMD cannot instantiate the module
export RUSTFLAGS="$RUSTFLAGS -C target-feature=+simd128,+bulk-memory --remap-path-prefix=$(pwd)/rust=rust --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo"
cargo build --release --target wasm32-unknown-unknown --manifest-path rust/Cargo.toml --target-dir rust/target
wasm-opt -O3 --enable-simd --enable-bulk-memory --converge --strip-debug --strip-producers rust/target/wasm32-unknown-unknown/release/spark_wasm.wasm -o spark.wasm
rm -rf rust/target
ls -l spark.wasm
