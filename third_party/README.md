# Vendored Windows WebView2 dependencies

- `webview/webview.h`: webview 0.12.0, commit `3ab4b5d722438fc8a13e6ca830c5e2372d19a01d`, <https://github.com/webview/webview>. MIT license: `webview/LICENSE`.
- `webview2/WebView2.h`: Microsoft WebView2 SDK header as distributed by <https://github.com/jchv/OpenWebView2Loader> at commit `fb3a1687029b986b235dc64d98b395d0cd581494`. BSD-style license: `webview2/LICENSE.txt`.
- `webview2/EventToken.h`: a small ABI-compatible definition for MinGW builds, authored for this project.

The Windows executable requires the separately installed Microsoft Edge WebView2 Runtime. `webview` uses its built-in loader to locate that runtime; no additional WebView2Loader DLL is included. The game disables browser accelerator keys where supported and reports an error if the runtime is too old. This is an embedded web renderer, not a native 3D engine. Runtime behavior, graphics, audio and networking must be verified on Windows before release.
