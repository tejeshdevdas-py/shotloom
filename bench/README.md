# Shotloom performance measurements

## Repeat PNG exports in 1.2

Shotloom can now reuse an encoded image across visits to Export. Changing a title leaves the pixels alone. A change to the source, crop, marks or style invalidates the results immediately. The in-memory cache holds up to four files totaling at most 8,000,000 bytes. Images larger than that limit still benefit from sharing the size preview and the download within one dialog.

[Measured distributions and build hashes](results/v1.2.0-repeat-exports.json) · [Benchmark](repeat-exports.mjs)

| PNG preparation, median | Exports per build | 1.1.0 | 1.2.0 | 1.2.0 encoder calls |
| --- | ---: | ---: | ---: | ---: |
| First export | 10 | 64.25 ms | 61.5 ms | 10 |
| Repeat, unchanged | 30 | 46.9 ms | 2.1 ms | 0 |
| First export after an edit | 10 | 43.2 ms | 42.3 ms | 10 |
| Repeat after that edit | 10 | 40.9 ms | 2.1 ms | 0 |

Version 1.1.0 encoded every request. Version 1.2.0 skipped all 40 redundant encodes. The first export and the first one after an edit took similar times across builds. The standalone app grew from 513,617 to 543,312 bytes with the new panels, project format and export controls.

The test ran in headless Chrome on Windows. It discarded a warm-up pair and alternated the build order for ten more pairs. Each page imported the same synthetic 1920 × 1080 screenshot, framed it with solid padding and exported a 2352 × 1512 PNG. Each run made three unchanged repeats, changed the padding color, exported again and repeated that export once.

The timer starts when the script clicks Export and stops when the browser receives the encoded file at the download link. Clicking Download immediately bypasses the file-size preview delay. The test excludes user input time, saving to disk and verification of the bytes. Results depend on the machine, browser and image. The benchmark checks identical bytes for both builds and for unchanged repeats, and checks for a new encode and different bytes after each edit.

Solid padding with no shadow or rounding isolates the encoder from small variations in browser rendering. In a separate spot check of the bundled gradient example, up to 13 of 8,530,704 channel values differed by one level between pages, including variation across runs of the same version. The repeat benchmark requires exact matches.

Run this comparison from the repository root with Chrome and the development dependencies installed. Supply local copies of [Shotloom 1.1.0](https://github.com/tejeshdevdas-py/shotloom/releases/download/v1.1.0/Shotloom.html) and [Shotloom 1.2.0](https://github.com/tejeshdevdas-py/shotloom/releases/download/v1.2.0/Shotloom.html).

```sh
node bench/repeat-exports.mjs /path/to/Shotloom-1.1.0.html /path/to/Shotloom-1.2.0.html
```

## Preview and startup in 1.1

The editor changed in three places. It decodes a smaller built-in landscape, previews a cheaper shadow mask while keeping the export mask at full quality, and reuses the background beneath annotations. When a mark moves, the preview repaints overlapping layers as a group. Ink near the frame boundary triggers a full redraw to preserve the clipped edges.

### Released build comparison

| Measurement | 1.0.0 | 1.1.0 | Change |
| --- | ---: | ---: | ---: |
| Standalone file | 721,577 B | 513,617 B | 28.8% smaller |
| Initial example ready, median | 110.9 ms | 91.9 ms | 17.1% less time |
| Redaction drag, 48 updates, median | 1,696.7 ms | 94.4 ms | 94.4% less time |

[Raw samples](results/compare.json) · [Comparison script](compare.mjs)

These measurements come from one Windows machine running headless Chrome 159 at a 1440 × 900 viewport. The test alternated the two local HTML files, discarded the first pair and kept nine pairs. Startup ends after the first canvas pixel read. The drag uses a synthetic 3840 × 2160 screenshot. It warms up the renderer, then takes the median of three batches of 48 pointer moves per page. Each move drains an animation callback and reads a pixel to force rendering to finish. The center must be black at the end of every run.

The drag measurement isolates drawing work. It excludes display refresh intervals, and forced pixel reads can be especially expensive on some machines. These numbers cannot predict interactive frame rates on other hardware. The separate [renderer comparison](results/preview.json) measures a different workload with multiple annotations and CPU-oriented surfaces.

### 264 optimization iterations

An iteration evaluated one distinct candidate against a reference and recorded whether it met a quality threshold. Baselines, repeated timings, the six final shadow rechecks and correctness checks are excluded from the count.

#### 144 alternate encodings

[Encoding log](results/image.csv) · [Search script](assets.cjs) · [Original image](fixtures/landscape.png)

The experiment varied WebP quality, encoder effort, preset, and chroma subsampling. It searched around the lowest acceptable quality in each family, recorded a content hash for every candidate and retained the smallest qualifying image. All 144 hashes were distinct. Row 0 is the 1.0.0 reference.

The quality checks compare each decoded image with the source PNG using an 8 × 8 block luma similarity measure at two resolutions and a color error limit. The minimum similarities were 0.975 at 1440 × 810 and 0.988 at 768 × 432, with RGB root mean square error at most 6 on a 0–255 scale. **Candidate 86** scored 0.982958, 0.988159 and 4.8085 respectively, reducing the sample from 432,896 to 252,048 bytes. These limits apply only to the sample artwork. User screenshots follow the chosen export settings.

#### 120 preview shadow configurations

[Shadow log](results/shadow.csv) · [Search script](shadows.mjs)

The test varied the maximum mask edge and shadow margin in 120 combinations. Each candidate rendered four fixtures covering portrait and landscape screens, high and low shadow strength, and an image with transparent holes. We measured the median of three batches. A configuration qualified if root mean square color error was at most 0.65 and no channel differed by more than 8 levels from the full-size reference. 81 qualified.

The six fastest qualifying configurations ran again for 11 batches each. Rows 121–126 in the log are these rechecks. The selected 480-pixel mask with 15% margin took a median 7.1 ms for four fixtures, compared with 8.2 ms for the 1200-pixel mask. Its maximum color error was 6 levels. The exported image continues to use the 1200-pixel mask and 19% margin.

### Correctness checks

The [preview check](preview.mjs) compares 129 edits against full redraws at the same shadow settings, including glass, solid and transparent compositions. The recorded run differed on 104 of 111,800,000 channel values, by at most one level. The [redaction tests](../tests/redaction.mjs) separately require exact equality between decoded exports when only concealed source pixels change.

### Reproduce the 1.1 experiments

Use local copies of [Shotloom 1.0.0](https://github.com/tejeshdevdas-py/shotloom/releases/download/v1.0.0/Shotloom.html) and [Shotloom 1.1.0](https://github.com/tejeshdevdas-py/shotloom/releases/download/v1.1.0/Shotloom.html) for the historical comparison.

```sh
node bench/compare.mjs /path/to/Shotloom-1.0.0.html /path/to/Shotloom-1.1.0.html
node bench/preview.mjs
node bench/shadows.mjs
```

The optional artwork experiment uses Sharp 0.35.5. It writes `selected.webp` and `asset-sweep.json` in the working directory. The production build does not depend on Sharp.

```sh
npm install --no-save --package-lock=false sharp@0.35.5
node bench/assets.cjs
```
