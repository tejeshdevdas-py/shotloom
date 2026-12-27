# Shotloom

Frame, annotate, and redact screenshots in a single offline HTML file.

**[Download Shotloom.html](https://github.com/tejeshdevdas-py/shotloom/releases/latest/download/Shotloom.html)** · [Release notes](https://github.com/tejeshdevdas-py/shotloom/releases/latest) · [MIT license](LICENSE)

![Shotloom showing the Dolomites sample with a browser frame and an apricot background](docs/editor.png)

## Make your first image

1. Download the HTML file and open it in a recent desktop browser. Chrome is the browser used in the test suite. You can try every tool on the included example.
2. Open a file, drop it on the editor, or paste a screenshot from your clipboard.
3. Choose a background. Adjust padding, corner radius, shadow, aspect ratio, and the optional browser frame.
4. Drag on the screenshot to crop, draw, highlight, or cover sensitive details. Click to place text or a numbered marker. Select a mark to move, restyle, or delete it.
5. Choose **Copy** for a 1× PNG or **Export** for PNG, JPEG, or WebP at 0.5×, 1×, 2×, or 3×. The export dialog shows the final pixel dimensions.

To keep the screenshot's original dimensions, choose Auto, set padding and corner radius to zero, and turn off the frame. Use a transparent background and zero shadow to preserve transparency.

## Privacy and limits

- All editing runs in your browser. The app embeds its assets and makes no network requests. There is no account, upload service, telemetry, or saved project on disk. **Export before closing or reloading.** Undo can recover recent edits and imports while the tab stays open.
- Use **Redact** for private content. Cover the full area, including a margin around text. The export pipeline removes cropped pixels and paints opaque redactions at source resolution before resizing and casting shadows. Highlight is translucent. Check the exported image and file name before sharing.
- Open PNG, JPEG, WebP, GIF, AVIF, or BMP files supported by your browser. Animated images become stills. JPEG exports have a white matte. WebP encoding and clipboard access depend on browser support and permissions.
- Imports and exports are limited to 32 million pixels and 16,384 pixels per side. Device memory can impose lower limits. Undo holds up to 75 edits and prunes old images when the retained bitmaps exceed 64 million pixels.

## Keyboard shortcuts

Use Command in place of Ctrl on a Mac. Press `?` for help.

| Action | Keys |
| --- | --- |
| Open, paste, export | Ctrl+O, Ctrl+V, Ctrl+S |
| Copy PNG | Ctrl+Shift+C or the Copy button |
| Undo, redo | Ctrl+Z, Ctrl+Shift+Z |
| Select, pan, crop | V, H, C |
| Arrow, rectangle, ellipse | A, R, O |
| Freehand, highlight, text | P, M, T |
| Number, redact | N, B |
| Zoom, fit, actual size | + / −, 0, 1 |
| Move a selected mark | Arrow keys, Shift for 10 pixels |
| Remove a mark, cancel a gesture | Delete, Esc |

## Develop

Use Node.js 24 or newer and npm. The app uses TypeScript, Canvas 2D, and esbuild.

```sh
git clone https://github.com/tejeshdevdas-py/shotloom.git
cd shotloom
npm ci --ignore-scripts
npm run dev
```

Open [the local editor](http://127.0.0.1:4173/) and reload after edits. Run `npm run build` to produce the distributable file at `dist/Shotloom.html`. The output needs no server or runtime package installation.

### Verify a change

```sh
npm run check
```

This runs strict type checking, Node tests, the production build, and Playwright checks against the standalone file. Install Google Chrome or set `CHROME_PATH` to a Chromium executable. Browser checks cover mouse and touch interaction, editing, import, download, and prevention of network requests. The redaction suite changes pixels under a mask or outside a crop and compares the entire decoded PNG across all export scales. It mocks clipboard writes.

### Where to contribute

- [model.ts](src/model.ts) tracks document layout and history. [editor.ts](src/editor.ts) translates gestures into edits.
- [marks.ts](src/marks.ts), [render.ts](src/render.ts), and [wallpapers.ts](src/wallpapers.ts) draw the composition.
- [files.ts](src/files.ts) handles decoding and export. Keep the redaction regression tests passing when changing this pipeline.

Small, focused pull requests are welcome. Include a regression test for behavior changes. Use synthetic screenshots in bug reports and test fixtures.

## Credits and license

Shotloom is released under the [MIT license](LICENSE). It includes [Lucide icons](docs/LICENSE-lucide.txt) and the [Inter typeface](docs/LICENSE-inter.txt) under their respective licenses. The distribution embeds these notices. See [sample artwork](src/artwork.md) for the origin of the generated mountain landscape.
