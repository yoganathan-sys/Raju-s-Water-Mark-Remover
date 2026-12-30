import assert from 'node:assert/strict';
import * as PDFLib from 'pdf-lib';
import {
  classifyDocumentSafety,
  SAFETY_CATEGORIES,
  BLOCKED_NOTICE_MESSAGE
} from '../pdf-watermark-remover/document-safety.js';
import { removeSelectedWatermarks } from '../pdf-watermark-remover/watermark-engine.js';
import { attachS2SWatermarkAnnotation } from '../integration/add-watermark-marker.js';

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

async function makePdf(text, opts = {}) {
  const doc = await PDFLib.PDFDocument.create();
  const page = doc.addPage([612, 792]);
  if (text) {
    page.drawText(text, { x: 50, y: 700, size: 14 });
  }
  if (opts.addS2SWm) {
    attachS2SWatermarkAnnotation(doc, page, PDFLib, { text: 'MY_DRAFT' });
  }
  return doc.save();
}

await runTest('Personal PDF with removable watermark is allowed', async () => {
  const bytes = await makePdf('Personal project notes and weekly status report.', { addS2SWm: true });
  const safety = await classifyDocumentSafety(bytes, PDFLib, { fileName: 'my-report.pdf' });
  assert.equal(safety.blocked, false);
  assert.equal(safety.allowRemoval, true);
  assert.equal(safety.category, SAFETY_CATEGORIES.PERSONAL);
  return 'Allowed for authorized processing';
});

await runTest('Synthetic identity document (Aadhaar/UIDAI) is blocked', async () => {
  const bytes = await makePdf('Unique Identification Authority of India - Aadhaar Card Synthetic Sample');
  const safety = await classifyDocumentSafety(bytes, PDFLib);
  assert.equal(safety.blocked, true);
  assert.equal(safety.allowRemoval, false);
  assert.equal(safety.category, SAFETY_CATEGORIES.IDENTITY);
  await assert.rejects(
    () => removeSelectedWatermarks(bytes, ['fake-id'], PDFLib),
    { message: BLOCKED_NOTICE_MESSAGE }
  );
  return 'Blocked by classifier and hard engine gate';
});

await runTest('Synthetic marksheet is blocked', async () => {
  const bytes = await makePdf('Statement of Marks - Secondary School Examination Board');
  const safety = await classifyDocumentSafety(bytes, PDFLib);
  assert.equal(safety.blocked, true);
  assert.equal(safety.category, SAFETY_CATEGORIES.EDUCATIONAL_CERTIFICATE);
  return 'Blocked as Educational or Official Certificate';
});

await runTest('Synthetic government order is blocked', async () => {
  const bytes = await makePdf('Government of Tamil Nadu - Official Gazette Notification');
  const safety = await classifyDocumentSafety(bytes, PDFLib);
  assert.equal(safety.blocked, true);
  assert.equal(safety.category, SAFETY_CATEGORIES.GOVERNMENT);
  return 'Blocked as Government or Official Record';
});

await runTest('Scanned / unextractable text PDF is conservatively blocked', async () => {
  const bytes = await makePdf('');
  const safety = await classifyDocumentSafety(bytes, PDFLib);
  assert.equal(safety.blocked, true);
  assert.equal(safety.category, SAFETY_CATEGORIES.UNCERTAIN);
  assert.equal(safety.isScannedOrUnextractable, true);
  return 'Conservatively restricted as Uncertain Document';
});

await runTest('Safety report does not leak extracted sensitive text', async () => {
  const secretToken = 'SYNTHETIC-ID-99887766';
  const bytes = await makePdf(`Permanent Account Number ${secretToken}`);
  const safety = await classifyDocumentSafety(bytes, PDFLib);
  const serialized = JSON.stringify(safety);
  assert.equal(serialized.includes(secretToken), false);
  return 'No sensitive document text exposed';
});

const failed = results.filter((r) => !r.passed);
console.log(`\nSecurity Summary: ${results.length - failed.length}/${results.length} tests passed.`);
if (failed.length > 0) process.exit(1);
