# Rust sources

The readers of `cerojs/qr` and `cerojs/barcode`, written here without crates. Each folder is compiled on its own to one small WebAssembly module without imports. `pnpm wasm:build` writes them to `pkgs/@cerojs/src/_internal/wasm/`, and the result is committed: nobody needs Rust to build or test `cerojs`. `pnpm wasm:build --check` fails if they are not those of the sources.

It needs the Rust of `rust-toolchain.toml`, and `wasm-opt` from binaryen. The files in the package were built with version 133, and another can give other bytes.

| Crate     | Reads                                                                 | Size    |
| --------- | --------------------------------------------------------------------- | ------- |
| `qr`      | QR codes. Ported from [paulmillr/qr](https://github.com/paulmillr/qr) | 24.4 KB |
| `ean`     | EAN-13, EAN-8 and UPC-A                                               | 5.1 KB  |
| `code128` | Code 128                                                              | 5.1 KB  |

`shared/` is not a crate. Its files are included with `#[path]`: `pixels.rs` takes an image and keeps how light each pixel is, and `linear.rs` turns rows into the widths of bars, and accepts a text when two rows agree.

A bundler cannot remove part of a WebAssembly module, so do not merge the crates: an app would ship them all.

A code read wrong is worse than one not found. `test/readers.test.ts` checks that no reader does it. The QR reader takes the same decisions as the TypeScript it was ported from, to the order of the operations: it gave the recorded result for each of 536 photos, which are in the old repository (`pnpm vectors:qr` there). Run them again after a change in `qr`.
