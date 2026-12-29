# Attaching PDF Watermark Remover to Study2Success

This module is built to drop straight into the existing Study2Success website at `/pdf-watermark-remover/`.

## 1. Copy the tool route
Copy the `pdf-watermark-remover/` folder into your website's public/static root so it is served at:

```
https://study2success.com/pdf-watermark-remover/
```

## 2. Add the tool card on `/pdf-tools/`
Insert the snippet from `integration/tool-card-snippet.html` inside the **Organize & Edit PDF** tool grid on `/pdf-tools/`, keeping the existing **Add Watermark** card.

- Reuse your existing card CSS classes if they already match the Study2Success PDF Tools page.
- Update the **Organize & Edit PDF** tool count (or compute it dynamically from the card list).

## 3. Tag watermarks created by your existing Add Watermark tool (TYPE C)
Import `attachS2SWatermarkAnnotation` from `integration/add-watermark-marker.js` in your existing Add Watermark processor (or add `NM: 'S2S_WATERMARK'` / `S2SMarker: 'S2S_WATERMARK'` to the watermark annotation/Form XObject).

Newly created Study2Success watermarks will then be automatically detected as **Study2Success Watermark (TYPE C)** and safely removable without affecting any other page content.

## 4. Verify navigation links
- Topbar and breadcrumb links in `pdf-watermark-remover/index.html` already point to `/` and `/pdf-tools/`.
- Update them only if your site uses a different base path.
