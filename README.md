# Study2Success — PDF Watermark Remover

A privacy-focused, browser-side **PDF Watermark Remover** module built to integrate into the Study2Success PDF Tools collection (`/pdf-watermark-remover/`).

## Features

- **Multi-Method Watermark Detection & Removal** (`pdf-watermark-remover/watermark-engine.js`)
  - **Method A — Watermark Annotations:** Detects and removes `/Watermark` annotations, watermark `/Stamp` annotations, and `S2S_WATERMARK`-tagged elements.
  - **Method B — Content-Stream Text Watermarks:** Scores `BT...ET` text blocks by rotation, font size, transparency, repetition across pages, and watermark keywords. Flags candidates as *Review Required* so nothing is deleted blindly.
  - **Method C — Vector / Form XObject Overlays:** Detects labeled Form XObjects and Optional Content Groups (`/OC`).
  - **Method D — Image XObject Watermarks:** Detects image XObjects explicitly tagged or named as watermarks without removing ordinary photos or diagrams.
  - **Method E — Flattened / Embedded Check:** Honestly reports when no safely removable watermark object exists. Never uses white rectangles or destructive rasterization.
- **Remove All Clickable Hyperlinks:** Removes `/Subtype /Link` annotations (HTTP/HTTPS, internal GoTo, `mailto:`, file links) across all pages while preserving visible text beneath them.
- **Remove Visible Website Links:** Detects visible URLs, domains, and email addresses across all pages with **Select All URLs** / **Clear All** controls and removes only selected exact `BT...ET` text blocks.
- **Document Safety & Privacy Protection** (`pdf-watermark-remover/document-safety.js`)
  - Blocks processing for protected **Identity Documents**, **Educational & Official Certificates**, **Government & Official Records**, digitally signed PDFs, and conservatively restricts **Uncertain / Scanned** PDFs with unextractable text.
  - No user-controlled bypass for blocked categories; enforced both in the UI and inside `removeSelectedWatermarks()`.
  - 100% browser-side processing — files are never uploaded to external servers, logged, or stored persistently.
  - Releases temporary Blob URLs and PDF.js document instances after use.
- **PDF Preview & Diagnostics:** Uses Mozilla PDF.js for full-page previews, thumbnails, zoom controls, cleaned PDF preview, and a PDF Structure diagnostic panel.
- **Study2Success Branding:** Matches `#006B50`, `#008565`, `#DDF52D`, `#F4F8F5`, `#FFFFFF`, and `#12352B` with responsive desktop/tablet/mobile layouts.

## Project Structure

```text
├── index.html                        # Redirects to ./pdf-watermark-remover/
├── pdf-watermark-remover/
│   ├── index.html                    # Main PDF Watermark Remover page
│   ├── styles.css                    # Study2Success branded stylesheet
│   ├── document-safety.js            # Conservative document safety classifier
│   ├── watermark-engine.js           # Multi-method detection, removal & link cleanup engine
│   └── app.js                        # UI controller & PDF.js preview
├── integration/
│   ├── tool-card-snippet.html        # Drop-in tool card for /pdf-tools/
│   ├── add-watermark-marker.js       # Helper to tag Study2Success-generated watermarks
│   └── INTEGRATION.md                # Integration steps
└── tests/
    ├── generate-and-test.mjs         # Watermark & link engine regression tests
    ├── security-test.mjs             # Document safety & privacy protection tests
    └── fixtures/                     # Synthetic test PDFs
```

## Running Locally

Start a static HTTP server from the project root and open `/pdf-watermark-remover/`:

```bash
# Using Python
python -m http.server 8080

# Or using Node.js
npx serve -l 8080 .
```

Then visit:

```text
http://127.0.0.1:8080/pdf-watermark-remover/
```

## Running Tests

```bash
npm --prefix tests install
node tests/generate-and-test.mjs
node tests/security-test.mjs
```

## Integration

See [`integration/INTEGRATION.md`](integration/INTEGRATION.md) for instructions on attaching `/pdf-watermark-remover/` and the **Remove Watermark** card into the existing Study2Success website.

## License & Intended Use

Intended solely for PDF documents you own or are authorized to modify. Protected government documents, identity documents, and official certificates are blocked from watermark removal.
