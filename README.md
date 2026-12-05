# Simulink Model Viewer

A read-only viewer for Simulink `.slx` models that runs entirely in the browser. No MATLAB, no install, no build step, no server — and the model file never leaves your machine.

> **Status: early.** The port-placement rules have been checked against a real model's line data, but the app as a whole has had very little testing in a browser. Expect rough edges, and please report what you find.

## Usage

1. Download or clone this repository.
2. Open `index.html` in a recent browser (Chrome/Edge 80+, Firefox 113+, Safari 16.4+).
3. Drop an `.slx` file onto the page, or click **Open .slx**.

| Action | How |
|---|---|
| Open a subsystem | Double-click it, or select it and press Enter |
| Go up one level | Esc, the **Up** button, or the breadcrumb |
| Pan / zoom | Drag / scroll wheel (or `+` and `-`) |
| Fit diagram to window | `F` |
| Reset zoom to 100% | `1` |
| Search blocks | `/` |
| Inspect a block or signal | Click it |

When the page is served over HTTP, `index.html?model=path/to/file.slx` loads a model directly.

## Features

- Blocks, signal lines with branches and arrowheads, annotations and areas, drawn as SVG in the model's own colours.
- Dedicated icons for common block types (Gain, Sum, Product, Mux/Demux, Integrator, Scope, switches, sources, sinks and more). Other types are drawn as a labelled rectangle.
- Mask icons built from `plot`, `patch`, `disp` and `text` commands with literal numeric arguments.
- Subsystem navigation with a breadcrumb, a hierarchy tree, and browser back/forward.
- Details panel showing a block's parameters, mask parameters and the defaults in effect; for a signal, its source and destinations.
- Goto/From matching: selecting one lists and highlights every block that uses the same tag.
- Block search across the whole model by name, type and key parameter values.
- Export of the current diagram as a standalone SVG file.

## Limitations

- **Legacy `.mdl` files** are not supported. Re-save as `.slx` in Simulink.
- **Library links and model references** are shown as blocks, but their content lives in other files and is not loaded.
- **Stateflow charts** and MATLAB Function block contents are not rendered.
- **Protected models** (`.slxp`) are encrypted and cannot be viewed.
- **Mask icons** that depend on workspace variables, `image`, or other MATLAB functions are skipped.
- **Port positions** are not stored in the file and are re-derived, so a line may occasionally meet a block slightly off.
- Anything that needs MATLAB to evaluate (variant conditions, port counts computed from variables) is approximated or ignored.

## How it works

An `.slx` file is a ZIP archive of XML. The viewer unzips it with the browser's built-in `DecompressionStream`, parses the block diagram XML, re-derives what Simulink does not store (port positions, block icons), and emits SVG.

| File | Role |
|---|---|
| `src/zip.js` | Minimal ZIP reader |
| `src/xml.js` | Small XML parser |
| `src/model.js` | `.slx` → model tree (systems, blocks, lines, annotations, masks, defaults) |
| `src/geometry.js` | Orientation, port counts, port positions, line routing |
| `src/mask.js` | Interpreter for mask icon drawing commands |
| `src/blocks.js` | Block icon drawing |
| `src/render.js` | System → SVG markup |
| `src/app.js`, `src/app.css` | Browser UI |

Everything except `app.js` is free of DOM dependencies and produces plain strings, so the same core could back a command-line exporter or an editor extension. The files are classic scripts sharing one `SLX` namespace, which is what lets `index.html` work when opened straight from disk.

## Disclaimer

This is an independent project and is not affiliated with or endorsed by MathWorks. MATLAB, Simulink and Stateflow are registered trademarks of The MathWorks, Inc.
