# cargo check log
commit: ad7cf600fbe19f92c811e0f0645f28504c71f6e9
run: 46924770901

```
[1m[92m    Updating[0m crates.io index
[1m[92m     Locking[0m 420 packages to highest compatible versions
[1m[92m      Adding[0m bevy v0.14.2 [1m[33m(available: v0.20.1)[0m
[1m[92m    Checking[0m liminal-sim v0.1.0 (/home/runner/work/LininalTest2/LininalTest2/rust/crates/liminal-sim)
[1m[92m    Checking[0m liminal-render v0.1.0 (/home/runner/work/LininalTest2/LininalTest2/rust/crates/liminal-render)
[1m[92m    Checking[0m liminal-library-cli v0.1.0 (/home/runner/work/LininalTest2/LininalTest2/rust/crates/liminal-cli)
[1m[92m    Checking[0m liminal-game v0.1.0 (/home/runner/work/LininalTest2/LininalTest2/rust/crates/liminal-game)
[1m[33mwarning[0m[1m: falling back to `f32` as the trait bound `f32: From<f64>` is not satisfied[0m
   [1m[94m--> [0msrc/app.rs:306:38
    [1m[94m|[0m
[1m[94m306[0m [1m[94m|[0m                         resolution: (1600.0, 900.0).into(),
    [1m[94m|[0m                                      [1m[33m^^^^^^[0m [1m[33mhelp: explicitly specify the type as `f32`: `1600.0_f32`[0m
    [1m[94m|[0m
    [1m[94m= [0m[1mwarning[0m: this was previously accepted by the compiler but is being phased out; it will become a hard error in a future release!
    [1m[94m= [0m[1mnote[0m: for more information, see issue #154024 <https://github.com/rust-lang/rust/issues/154024>
    [1m[94m= [0m[1mnote[0m: `#[warn(float_literal_f32_fallback)]` (part of `#[warn(future_incompatible)]`) on by default

[1m[33mwarning[0m[1m: use of deprecated associated function `bevy::bevy_color::Color::rgb`: Use `Color::srgb` instead[0m
   [1m[94m--> [0msrc/app.rs:366:28
    [1m[94m|[0m
[1m[94m366[0m [1m[94m|[0m         base_color: Color::rgb(0.62, 0.55, 0.46),
    [1m[94m|[0m                            [1m[33m^^^[0m
    [1m[94m|[0m
    [1m[94m= [0m[1mnote[0m: `#[warn(deprecated)]` on by default

[1m[33mwarning[0m[1m: use of deprecated associated function `bevy::bevy_color::Color::rgb`: Use `Color::srgb` instead[0m
   [1m[94m--> [0msrc/app.rs:373:28
    [1m[94m|[0m
[1m[94m373[0m [1m[94m|[0m         base_color: Color::rgb(
    [1m[94m|[0m                            [1m[33m^^^[0m

[1m[33mwarning[0m[1m: use of deprecated associated function `bevy::bevy_color::Color::rgb`: Use `Color::srgb` instead[0m
   [1m[94m--> [0msrc/app.rs:425:27
    [1m[94m|[0m
[1m[94m425[0m [1m[94m|[0m             color: Color::rgb(palette.zenith[0], palette.zenith[1], palette.zenith[2]),
    [1m[94m|[0m                           [1m[33m^^^[0m

[1m[33mwarning[0m[1m: use of deprecated associated function `bevy::bevy_color::Color::rgb`: Use `Color::srgb` instead[0m
   [1m[94m--> [0msrc/app.rs:443:23
    [1m[94m|[0m
[1m[94m443[0m [1m[94m|[0m         color: Color::rgb(
    [1m[94m|[0m                       [1m[33m^^^[0m

[1m[33mwarning[0m[1m: use of deprecated associated function `bevy::bevy_color::Color::rgb`: Use `Color::srgb` instead[0m
   [1m[94m--> [0msrc/app.rs:455:31
    [1m[94m|[0m
[1m[94m455[0m [1m[94m|[0m                 color: Color::rgb(flashlight.color[0], flashlight.color[1], flashlight.color[2]),
    [1m[94m|[0m                               [1m[33m^^^[0m

[1m[33mwarning[0m[1m: use of deprecated associated function `bevy::bevy_color::Color::rgba`: Use `Color::srgba` instead[0m
   [1m[94m--> [0msrc/app.rs:476:31
    [1m[94m|[0m
[1m[94m476[0m [1m[94m|[0m                 color: Color::rgba(0.85, 0.82, 0.75, 0.92),
    [1m[94m|[0m                               [1m[33m^^^^[0m

[1m[33mwarning[0m[1m: use of deprecated associated function `bevy::bevy_color::Color::rgba`: Use `Color::srgba` instead[0m
   [1m[94m--> [0msrc/app.rs:494:31
    [1m[94m|[0m
[1m[94m494[0m [1m[94m|[0m                 color: Color::rgba(0.72, 0.74, 0.70, 0.85),
    [1m[94m|[0m                               [1m[33m^^^^[0m

[1m[33mwarning[0m[1m: use of deprecated associated function `bevy::bevy_color::Color::rgba`: Use `Color::srgba` instead[0m
   [1m[94m--> [0msrc/app.rs:512:31
    [1m[94m|[0m
[1m[94m512[0m [1m[94m|[0m                 color: Color::rgba(0.88, 0.86, 0.80, 0.95),
    [1m[94m|[0m                               [1m[33m^^^^[0m

[1m[33mwarning[0m[1m: use of deprecated associated function `bevy::bevy_color::Color::rgb`: Use `Color::srgb` instead[0m
   [1m[94m--> [0msrc/app.rs:700:39
    [1m[94m|[0m
[1m[94m700[0m [1m[94m|[0m                         color: Color::rgb(
    [1m[94m|[0m                                       [1m[33m^^^[0m

[1m[33mwarning[0m[1m: use of deprecated associated function `bevy::bevy_color::Color::rgb`: Use `Color::srgb` instead[0m
   [1m[94m--> [0msrc/app.rs:838:32
    [1m[94m|[0m
[1m[94m838[0m [1m[94m|[0m             base_color: Color::rgb(part.color[0], part.color[1], part.color[2]),
    [1m[94m|[0m                                [1m[33m^^^[0m

[1m[91merror[E0308][0m[1m: mismatched types[0m
   [1m[94m--> [0msrc/app.rs:886:18
    [1m[94m|[0m
[1m[94m886[0m [1m[94m|[0m     dropped.0 += total.saturating_sub(cues.len());
    [1m[94m|[0m                  [1m[91m^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^[0m [1m[91mexpected `u64`, found `usize`[0m

[1m[91merror[E0277][0m[1m: cannot add-assign `usize` to `u64`[0m
   [1m[94m--> [0msrc/app.rs:886:15
    [1m[94m|[0m
[1m[94m886[0m [1m[94m|[0m     dropped.0 += total.saturating_sub(cues.len());
    [1m[94m|[0m               [1m[91m^^[0m [1m[91mno implementation for `u64 += usize`[0m
    [1m[94m|[0m
    [1m[94m= [0m[1mhelp[0m: the trait `AddAssign<usize>` is not implemented for `u64`
[1m[96mhelp[0m: `u64` implements trait `AddAssign<Rhs>`
   [1m[94m--> [0m/rustc/20ddd01716a87c0fcf06ae4752d85a4abc15bcdf/library/core/src/internal_macros.rs:61:8
    [1m[94m|[0m
    [1m[94m= [0m[1mnote[0m: `AddAssign<&u64>`
    [1m[94m|[0m
   [1m[94m::: [0m/home/runner/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/zerocopy-0.8.66/src/byteorder.rs:356:9
    [1m[94m|[0m
[1m[94m356[0m [1m[94m|[0m           impl<O: ByteOrder> core::ops::$trait_assign<$name<O>> for $native {
    [1m[94m|[0m           [1m[96m^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^[0m [1m[96m`AddAssign<zerocopy::byteorder::U64<O>>`[0m
[1m[94m...[0m
[1m[94m770[0m [1m[94m|[0m [1m[94m/[0m define_type!(
[1m[94m771[0m [1m[94m|[0m [1m[94m|[0m     A,
[1m[94m772[0m [1m[94m|[0m [1m[94m|[0m     "A 64-bit unsigned integer",
[1m[94m773[0m [1m[94m|[0m [1m[94m|[0m     U64,
[1m[94m...[0m   [1m[94m|[0m
[1m[94m785[0m [1m[94m|[0m [1m[94m|[0m     [U128]
[1m[94m786[0m [1m[94m|[0m [1m[94m|[0m );
    [1m[94m|[0m [1m[94m|_-[0m [1m[94min this macro invocation[0m
   [1m[94m--> [0m/rustc/20ddd01716a87c0fcf06ae4752d85a4abc15bcdf/library/core/src/ops/arith.rs:786:8
    [1m[94m|[0m
    [1m[94m= [0m[1mnote[0m: `AddAssign`
   [1m[94m::: [0m/rustc/20ddd01716a87c0fcf06ae4752d85a4abc15bcdf/library/core/src/ops/arith.rs:799:0
    [1m[94m|[0m
    [1m[94m= [0m[1mnote[0m: in this macro invocation
    [1m[94m= [0m[1mnote[0m: this error originates in the macro `forward_ref_op_assign` which comes from the expansion of the macro `define_type` (in Nightly builds, run with -Z macro-backtrace for more info)

[1m[33mwarning[0m[1m: variable does not need to be mutable[0m
   [1m[94m--> [0msrc/app.rs:586:9
    [1m[94m|[0m
[1m[94m586[0m [1m[94m|[0m     let mut state = &mut input.0;
    [1m[94m|[0m         [1m[94m----[0m[1m[33m^^^^^[0m
    [1m[94m|[0m         [1m[94m|[0m
    [1m[94m|[0m         [1m[94mhelp: remove this `mut`[0m
    [1m[94m|[0m
    [1m[94m= [0m[1mnote[0m: `#[warn(unused_mut)]` (part of `#[warn(unused)]`) on by default

[1mSome errors have detailed explanations: E0277, E0308.[0m
[1mFor more information about an error, try `rustc --explain E0277`.[0m
[1m[33mwarning[0m: `liminal-game` (bin "liminal-library" test) generated 12 warnings (3 duplicates)
[1m[91merror[0m: could not compile `liminal-game` (bin "liminal-library" test) due to 2 previous errors; 12 warnings emitted
[1m[33mwarning[0m: build failed, waiting for other jobs to finish...
[1m[33mwarning[0m: `liminal-game` (bin "LiminalLibrary") generated 12 warnings (9 duplicates)
[1m[91merror[0m: could not compile `liminal-game` (bin "LiminalLibrary") due to 2 previous errors; 12 warnings emitted
[1m[33mwarning[0m: `liminal-game` (bin "liminal-library") generated 12 warnings (12 duplicates)
[1m[91merror[0m: could not compile `liminal-game` (bin "liminal-library") due to 2 previous errors; 12 warnings emitted
[1m[33mwarning[0m: `liminal-game` (bin "LiminalLibrary" test) generated 12 warnings (12 duplicates)
[1m[91merror[0m: could not compile `liminal-game` (bin "LiminalLibrary" test) due to 2 previous errors; 12 warnings emitted
```
