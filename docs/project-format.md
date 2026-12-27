# Shotloom project format

A `.shotloom` file is a private working copy. It stores the complete source image, including pixels hidden by crops and redactions, and the full text of annotations. The file is unencrypted. Use a flattened PNG, JPEG or WebP to share a finished image.

## Version 1

The MIME type is `application/x-shotloom`. The header is 28 bytes. All five numeric fields are unsigned little-endian 32-bit integers.

| Offset | Size | Meaning |
| ---: | ---: | --- |
| 0 | 8 | ASCII `SHOTLOOM` |
| 8 | 4 | Format version, currently 1 |
| 12 | 4 | UTF-8 JSON byte length |
| 16 | 4 | Original PNG byte length |
| 20 | 4 | Active photo PNG byte length, zero when absent |
| 24 | 4 | CRC-32 of the JSON bytes, using the PNG polynomial and convention |

The three payloads follow immediately, in header order, with no gaps or trailing bytes. The browser encodes the loaded raster as PNG. This freezes animated inputs and omits the original file's container metadata. There is a second PNG only if a photo background is active.

The JSON object contains `title`, `crop`, `style` and `marks`. A crop is an integer rectangle in the original image, with its origin at the top left. Marks use source coordinates even when they fall outside that rectangle. The last mark is the front layer. The active address is stored in the style when the browser frame is visible. The file omits undo history, prior imports, zoom, selection and saved style presets.

## Reader requirements

- Bound the declared lengths before allocating or decoding. The JSON is limited to 4 MiB and each PNG to 132 MiB, 32 million pixels and 16,384 pixels per side.
- Check the version, exact total size, JSON checksum, PNG chunks and their CRCs. Checksums detect accidental damage. They do not authenticate files.
- Rebuild values from the format's allowed fields and ranges. A file can contain at most 4,096 marks, 150,000 points and 256,000 annotation characters, counted in UTF-16 code units.
- Replace the open document only after successful validation and decoding.

See the [reader and writer](../src/project-file.ts) for field validation and the [browser tests](../tests/project-file.mjs) for generated examples and malformed inputs.
