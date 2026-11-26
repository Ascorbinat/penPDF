# Third-party notices

PenPDF itself is MIT-licensed (see [LICENSE](LICENSE)). It is built on the open-source components below.
Their licence texts are included in the packaged app (inside `vendor/` and `node_modules/`) and in the packages named here.

| Component | Used for | Licence |
|---|---|---|
| [Electron](https://www.electronjs.org/) | Application shell (Chromium + Node.js). Packaged builds also contain `LICENSES.chromium.html` with the licences of Chromium's own dependencies | MIT |
| [pdf.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`) | Rendering PDF pages | Apache-2.0, © Mozilla Foundation |
| [pdf-lib](https://github.com/Hopding/pdf-lib) | Writing annotations and page changes into PDFs | MIT, © 2019 Andrew Dillon |
| [perfect-freehand](https://github.com/steveruizok/perfect-freehand) | Pressure-sensitive stroke outlines | MIT, © 2021 Stephen Ruiz Ltd |

## Files that ship inside pdf.js

pdf.js brings its own data files, which are copied into `vendor/pdfjs/` when you run `npm install`. Each folder carries its licence:

| Folder | Contents | Licence file |
|---|---|---|
| `cmaps/` | Adobe CMap resources | BSD-3-Clause, © Adobe Systems Incorporated (`cmaps/LICENSE`) |
| `iccs/` | ICC colour profiles | CC0 1.0 (`iccs/LICENSE`) |
| `standard_fonts/` | Foxit and Liberation fonts used when a PDF does not embed its fonts | `LICENSE_FOXIT`, `LICENSE_LIBERATION` |
| `wasm/` | OpenJPEG, JBIG2, qcms and QuickJS decoders compiled to WebAssembly | `LICENSE_OPENJPEG` (BSD-2-Clause), `LICENSE_JBIG2`, `LICENSE_QCMS` (MIT), `LICENSE_QUICKJS` (MIT) and the matching `LICENSE_PDFJS_*` files |

## Development-only tools

`electron-builder` (MIT) is used to create the installers and is not part of the app.

## Not affiliated

PenPDF is an independent project. It is not affiliated with or endorsed by Drawboard or any other PDF product mentioned for comparison.
