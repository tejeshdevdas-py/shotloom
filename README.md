# Shotloom

Frame, annotate, and redact screenshots in a single offline HTML file.

**[Download Shotloom.html](https://github.com/tejeshdevdas-py/shotloom/releases/latest/download/Shotloom.html)** · [Release notes](https://github.com/tejeshdevdas-py/shotloom/releases/latest) · [MIT license](LICENSE)

![Shotloom showing the Dolomites sample with a browser frame and an apricot background](docs/editor.png)

**New in 1.4** · The optional [checkout server](docs/checkout.md) sells a perpetual Premium license for a one-time US$19 through Stripe. After payment, buyers can copy the key or download a license file. The editor, layers, history, saved styles, project files and clipboard remain free.

## Export sizes

| Feature | Free | Premium |
| --- | :---: | :---: |
| PNG, JPEG and WebP at 0.5× or 1× | Yes | Yes |
| Automatic Fit when both standard sizes are too large | Yes | Yes |
| 2× and 3× exports | — | Yes |
| Custom width or height and long-edge presets | — | Yes |

Click **Unlock Premium** in the header or select a Premium size in Export. Paste a key from the publisher or choose **Open license file** and select a `.shotloom-license` file. Your selected dimensions stay in place during activation. Open the crown button to check status or remove the saved key from this browser.

The editor verifies the signed key offline. Licenses have no expiry or device limit. They can be shared and cannot be remotely revoked. The lock applies to this build. The MIT license still permits people to modify their own copies, and earlier versions remain available. See the [publisher guide](docs/premium.md) to issue keys manually.

## Try a purchase locally

From the source folder with Node.js 24 or newer, run `npm ci --ignore-scripts` and `npm run billing:demo`. Open [the demo editor](http://127.0.0.1:4174/), select **Unlock Premium**, then **Try demo checkout**. Simulate success and use the key in that same editor. Demo keys stop working when the server restarts. No Stripe account, email, or card is needed. See [Stripe setup and deployment](docs/checkout.md) for a separate, persistent checkout.

## Make your first image

1. Download Shotloom.html and open it in a recent browser such as Chrome or Edge. Try the editing tools on the included example.
2. Open a file, drop it on the editor, or paste a screenshot from your clipboard.
3. Choose a background. Adjust padding, corner radius, shadow, aspect ratio, and the optional browser frame.
4. Drag on the screenshot to crop, draw, highlight, or cover sensitive details. Click to place text or a numbered marker. Select a mark to drag its handles, change its color, duplicate it or move it between layers.
5. Choose **Copy** for a 1× PNG or **Export** for PNG, JPEG, or WebP. Choose a scale or use **Custom** with Premium to enter a width or height in pixels. Shotloom keeps the aspect ratio and rounds the other dimension to the nearest pixel. The four quick sizes set the longer edge.

## Resume an edit

Choose **Save project** to download a private `.shotloom` file. Use **Open** or drop the file into a fresh tab to restore the original image, crop, annotations, appearance and active background photo. Undo history and inactive background photos stay out of the file. There is no automatic project storage.

> **Keep project files private.** They include the original image under redactions, cropped-out pixels and editable text. Use **Export** or **Copy** for sharing, then check the resulting image.

## Work faster

- **Find a covered mark.** Open Layers and select its row. Use the up and down buttons to change drawing order. The panel flags marks partly or fully outside the crop.
- **Revisit an edit.** Open History and choose a step. You can move forward again until you make a new edit. The list stays in this tab and can include earlier images.
- **Repeat an export.** Download reuses the bytes shown in the size preview. Reopen Export to download the same image again, even after renaming it. Changing the artwork clears the cache, which holds at most four encodings and 8 MB total in memory.
- **Save a look.** Choose **+** beside Saved styles. Padding and corner radius scale with each screenshot. Applying a style takes one undo step. A custom background photo cannot be saved in a style.
- **Remove framing.** The eraser beside Canvas clears the frame, background, shadow and padding while preserving the crop and annotations. Undo restores the previous appearance.
- **Use the whole screen.** Press F to hide the settings or bring them back. Wheel zoom follows the pointer. To pinch on a touch screen, start in Select or Pan.
- **Fine-tune a mark.** Hold Shift while drawing to constrain angles or draw a square or circle. Hold Shift while dragging a corner to preserve proportions. Double-click a text label or number to edit it.
- **Match a brand color.** Enter a three- or six-digit hex value under Solid. Double-click a slider to restore that image's default value.

<details>
<summary>Dark mode, Layers and annotation handles</summary>

![Dark Shotloom workspace with a selected number above an arrow in Layers](docs/dark.png)

</details>

## Privacy and limits

- All editing runs in your browser. The app embeds its assets. In a checkout-enabled build, **Buy Premium** opens a separate page. No screenshot or project data goes to checkout. **Save a project or export an image before closing or reloading.**
- Your theme, activated license and any styles you explicitly save are kept in browser storage when available. Saved settings exclude screenshots, photo backgrounds, annotations, filenames and address text. If storage is unavailable, activation and settings last only for this tab. The browser may keep separate storage for different local file paths. Keep a copy of your license.
- Use **Redact** for private content. Cover the full area, including a margin around text. The export pipeline removes cropped pixels and paints opaque redactions at source resolution before resizing and casting shadows. Highlight is translucent. Check the exported image and file name before sharing.
- Open PNG, JPEG, WebP, GIF, AVIF, or BMP files supported by your browser. Animated images become stills. JPEG exports have a white matte. WebP encoding and clipboard access depend on browser support and permissions.
- Each raster is limited to 32 million pixels and 16,384 pixels per side. WebP exports stop at 16,383 pixels per side. Device memory can impose lower limits. Undo holds up to 75 edits and prunes old images when the retained bitmaps exceed 64 million pixels.
- Editable projects support up to 4,096 marks, 150,000 sampled points, 256,000 annotation characters and 4 MiB of settings. See [the file format](docs/project-format.md) for details.

## Keyboard shortcuts

Use Command in place of Ctrl on a Mac. Press `?` for help.

| Action | Keys |
| --- | --- |
| Open, paste, export | Ctrl+O, Ctrl+V, Ctrl+S |
| Save project | Ctrl+Shift+S |
| Copy PNG | Ctrl+Shift+C or the Copy button |
| Undo, redo | Ctrl+Z, Ctrl+Shift+Z |
| Select, pan, crop | V, H, C |
| Arrow, rectangle, ellipse | A, R, O |
| Freehand, highlight, text | P, M, T |
| Number, redact | N, B |
| Zoom, fit, actual size | + / −, 0, 1 |
| Move a selected mark | Arrow keys, Shift for 10 pixels |
| Duplicate, edit a label | Ctrl+D, Enter |
| Lower or raise a layer | [ or ], Shift for back or front |
| Select or reorder in Layers | ↑ or ↓, Alt+↑ or Alt+↓ |
| Hide or show settings | F |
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

This runs strict type checking, Node tests, the production build, Playwright checks, and preview comparisons. Install Google Chrome or set `CHROME_PATH` to a Chromium executable. Browser checks cover gestures, storage, import, download, cancellation and prevention of network requests. The redaction suite changes pixels under a mask or outside a crop and compares the entire decoded PNG across all export scales. It mocks clipboard writes.

### Where to contribute

- [model.ts](src/model.ts) tracks document layout and history. [editor.ts](src/editor.ts) translates gestures into edits.
- [marks.ts](src/marks.ts), [render.ts](src/render.ts), and [wallpapers.ts](src/wallpapers.ts) draw the composition.
- [preview.ts](src/preview.ts) redraws changed regions. [geometry.ts](src/geometry.ts) defines selection handles and constrained motion.
- [files.ts](src/files.ts) handles raster decoding and export. [encoding.ts](src/encoding.ts) manages repeat requests. Keep the redaction regression tests passing when changing this pipeline.
- [project-file.ts](src/project-file.ts) reads and writes editable projects. [panels.ts](src/panels.ts) and [layers.ts](src/layers.ts) connect the editor panels to the current document.
- [premium.ts](src/premium.ts) handles activation and storage. [license.ts](src/license.ts) verifies signatures. [export-dialog.ts](src/export-dialog.ts) checks access before encoding and downloading.

Small, focused pull requests are welcome. Include a regression test for behavior changes. Use synthetic screenshots in bug reports and test fixtures.

## Credits and license

Shotloom is released under the [MIT license](LICENSE). It includes [Lucide icons](docs/LICENSE-lucide.txt) and the [Inter typeface](docs/LICENSE-inter.txt) under their respective licenses. The distribution embeds these notices. See [sample artwork](src/artwork.md) for the origin of the generated mountain landscape.
