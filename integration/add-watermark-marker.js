/**
 * Helper for Study2Success's existing "Add Watermark" tool.
 *
 * Adds a separate /Watermark annotation tagged with the internal `S2S_WATERMARK`
 * marker so the PDF Watermark Remover tool can reliably detect and remove it
 * later without touching any other page content.
 *
 * @param {import('pdf-lib').PDFDocument} pdfDoc
 * @param {import('pdf-lib').PDFPage} page
 * @param {object} PDFLib
 * @param {{ text?: string }} [options]
 */
export function attachS2SWatermarkAnnotation(pdfDoc, page, PDFLib, options = {}) {
  const { PDFName, PDFString, PDFArray, PDFDict } = PDFLib;
  const { width, height } = page.getSize();
  const label = options.text ? `S2S_WATERMARK: ${options.text}` : 'S2S_WATERMARK';

  const annotDict = pdfDoc.context.obj({
    Type: 'Annot',
    Subtype: 'Watermark',
    Rect: [0, 0, width, height],
    NM: PDFString.of(label),
    T: PDFString.of('Study2Success'),
    Contents: PDFString.of(label),
    S2SMarker: PDFString.of('S2S_WATERMARK'),
    F: 4 // Print flag
  });

  const annotRef = pdfDoc.context.register(annotDict);
  const existing = page.node.get(PDFName.of('Annots'));
  if (existing instanceof PDFArray) {
    existing.push(annotRef);
  } else {
    const resolved = pdfDoc.context.lookupMaybe?.(existing, PDFArray);
    if (resolved) {
      resolved.push(annotRef);
    } else {
      page.node.set(PDFName.of('Annots'), pdfDoc.context.obj([annotRef]));
    }
  }
}
