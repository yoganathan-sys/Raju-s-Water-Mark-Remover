import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as PDFLib from 'pdf-lib';
import {
  validatePdfBytes,
  detectWatermarks,
  removeSelectedWatermarks,
  buildOutputFilename,
  FLATTENED_MESSAGE
} from '../pdf-watermark-remover/watermark-engine.js';
import { attachS2SWatermarkAnnotation } from '../integration/add-watermark-marker.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, 'fixtures');
await fs.mkdir(outDir, { recursive: true });

const results = [];

async function runTest(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, passed: true, detail });
    console.log(`PASS: ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    results.push({ name, passed: false, detail: err.message });
    console.error(`FAIL: ${name} — ${err.message}`);
  }
}

// 1. Method A — Separate watermark annotation
await runTest('METHOD A — Separate watermark annotation', async () => {
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawText('Original Study2Success document content', { x: 50, y: 700, size: 16 });
  const annot = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Watermark',
    Rect: [0, 0, 612, 792],
    Contents: PDFLib.PDFString.of('CONFIDENTIAL')
  });
  page.node.set(PDFLib.PDFName.of('Annots'), doc.context.obj([doc.context.register(annot)]));
  const bytes = await doc.save();
  await fs.writeFile(path.join(outDir, 'method-a-watermark-annot.pdf'), bytes);

  const report = await detectWatermarks(bytes, PDFLib);
  assert.equal(report.totalRemovable, 1);
  assert.equal(report.pages[0].elements[0].method, 'METHOD_A');

  const cleaned = await removeSelectedWatermarks(bytes, [report.pages[0].elements[0].id], PDFLib);
  assert.equal(cleaned.removedCount, 1);
  const after = await detectWatermarks(cleaned.bytes, PDFLib);
  assert.equal(after.totalCandidates, 0);
  return '1 annotation detected & removed, 0 remaining';
});

// 2. Method A / TYPE C — Study2Success-generated watermark
await runTest('TYPE C — Study2Success-generated watermark', async () => {
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawText('Authorized Study Notes', { x: 50, y: 720, size: 18 });
  attachS2SWatermarkAnnotation(doc, page, PDFLib, { text: 'DRAFT' });
  const bytes = await doc.save();
  await fs.writeFile(path.join(outDir, 'type-c-s2s-watermark.pdf'), bytes);

  const report = await detectWatermarks(bytes, PDFLib);
  assert.equal(report.totalRemovable, 1);
  assert.equal(report.pages[0].elements[0].type, 'TYPE_C');

  const cleaned = await removeSelectedWatermarks(bytes, [report.pages[0].elements[0].id], PDFLib);
  assert.equal(cleaned.removedCount, 1);
  const after = await detectWatermarks(cleaned.bytes, PDFLib);
  assert.equal(after.totalCandidates, 0);
  return 'S2S_WATERMARK detected & removed cleanly';
});

// 3. Method B — Diagonal transparent text watermark in content stream (multi-page)
await runTest('METHOD B — Diagonal transparent text watermark', async () => {
  const doc = await PDFLib.PDFDocument.create();
  for (let i = 0; i < 2; i++) {
    const page = doc.addPage([612, 792]);
    page.drawText(`Examination Question ${i + 1}: Keep this intact`, { x: 50, y: 720, size: 14 });
    page.drawText('CONFIDENTIAL DRAFT', {
      x: 120,
      y: 300,
      size: 40,
      rotate: PDFLib.degrees(45),
      opacity: 0.25
    });
  }
  const bytes = await doc.save();
  await fs.writeFile(path.join(outDir, 'method-b-diagonal-text.pdf'), bytes);

  const report = await detectWatermarks(bytes, PDFLib);
  assert.equal(report.totalCandidates, 2);
  assert.equal(report.totalReview, 2);
  assert.equal(report.pages[0].elements[0].method, 'METHOD_B');
  assert.equal(report.pages[0].elements[0].classification, 'review');

  const ids = report.pages.flatMap((p) => p.elements.map((e) => e.id));
  const cleaned = await removeSelectedWatermarks(bytes, ids, PDFLib);
  assert.equal(cleaned.removedCount, 2);
  assert.equal(cleaned.pagesModified, 2);
  await fs.writeFile(path.join(outDir, 'method-b-cleaned.pdf'), cleaned.bytes);

  const after = await detectWatermarks(cleaned.bytes, PDFLib);
  assert.equal(after.totalCandidates, 0);
  return '2 diagonal content-stream text blocks detected for review & safely removed';
});

// 4. Ordinary rotated small text should NOT be flagged as a watermark
await runTest('Ordinary rotated text is NOT falsely flagged', async () => {
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([612, 792]);
  page.drawText('Y-Axis Label (cm)', {
    x: 40,
    y: 400,
    size: 10,
    rotate: PDFLib.degrees(90)
  });
  const bytes = await doc.save();
  const report = await detectWatermarks(bytes, PDFLib);
  assert.equal(report.totalCandidates, 0);
  return 'Small rotated axis label preserved safely';
});

// 5. No watermark PDF
await runTest('No watermark PDF reports exact warning safely', async () => {
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([595, 842]);
  page.drawText('Clean document with no watermark', { x: 50, y: 780, size: 14 });
  const bytes = await doc.save();
  await fs.writeFile(path.join(outDir, 'no-watermark.pdf'), bytes);

  const report = await detectWatermarks(bytes, PDFLib);
  assert.equal(report.totalCandidates, 0);
  assert.equal(report.hasFlattenedNotice, true);
  assert.equal(report.message, FLATTENED_MESSAGE);
  return 'Reported 0 candidates without modifying document';
});

// 6. Multi-page PDF with rotation and selective removal
await runTest('Multi-page PDF with rotation and selective removal', async () => {
  const doc = await PDFLib.PDFDocument.create();
  const p1 = doc.addPage([612, 792]);
  p1.drawText('Page 1 text', { x: 40, y: 740, size: 14 });
  attachS2SWatermarkAnnotation(doc, p1, PDFLib, { text: 'P1-WM' });

  const p2 = doc.addPage([612, 792]);
  p2.setRotation(PDFLib.degrees(90));
  p2.drawText('Rotated page 2', { x: 40, y: 740, size: 14 });

  const p3 = doc.addPage([612, 792]);
  p3.drawText('Page 3 text', { x: 40, y: 740, size: 14 });
  attachS2SWatermarkAnnotation(doc, p3, PDFLib, { text: 'P3-WM' });

  const bytes = await doc.save();
  await fs.writeFile(path.join(outDir, 'multi-page-rotated.pdf'), bytes);

  const report = await detectWatermarks(bytes, PDFLib);
  assert.equal(report.pageCount, 3);
  assert.equal(report.totalRemovable, 2);
  assert.equal(report.pages[1].rotation, 90);

  const p1Id = report.pages[0].elements[0].id;
  const cleaned = await removeSelectedWatermarks(bytes, [p1Id], PDFLib);
  assert.equal(cleaned.removedCount, 1);
  assert.equal(cleaned.pagesModified, 1);
  assert.equal(cleaned.pagesUnchanged, 2);

  const reloaded = await PDFLib.PDFDocument.load(cleaned.bytes);
  assert.equal(reloaded.getPages()[1].getRotation().angle, 90);
  return 'Removed 1 of 2 watermarks, preserved page 2 rotation (90 deg)';
});

// 7. Corrupted / invalid PDF
await runTest('Corrupted PDF validation rejects invalid file', async () => {
  const badBytes = new TextEncoder().encode('NOT A REAL PDF FILE');
  const v = validatePdfBytes(badBytes, { name: 'broken.pdf' });
  assert.equal(v.valid, false);
  return `Rejected: ${v.error}`;
});

// 8. Output filename suffix
await runTest('Output filename suffix', async () => {
  assert.equal(buildOutputFilename('notes.pdf'), 'notes_watermark_removed.pdf');
  return 'notes_watermark_removed.pdf';
});

const failed = results.filter((r) => !r.passed);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} tests passed.`);
if (failed.length > 0) {
  process.exit(1);
}
