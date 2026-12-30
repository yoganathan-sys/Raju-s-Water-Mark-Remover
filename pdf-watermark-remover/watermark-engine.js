/**
 * Study2Success — Advanced Multi-Method PDF Watermark Remover Engine
 *
 * Works in both browsers (with window.PDFLib) and Node.js (with imported pdf-lib).
 *
 * Detection Methods:
 *  - METHOD_A: PDF watermark annotations (/Watermark, /Stamp with watermark metadata, S2S_WATERMARK)
 *  - METHOD_B: Text watermark detection in page content streams (BT...ET blocks with repeated
 *              text across pages, rotation, large font, or transparency). Supports safe removal
 *              of individually isolated BT...ET blocks when confirmed by the user.
 *  - METHOD_C: Vector graphics / Form XObject watermark overlays (labeled overlays, /OC layers,
 *              or semi-transparent rotated Form XObjects).
 *  - METHOD_D: Image XObject watermark overlays (independently tagged or explicitly named
 *              watermark images). Does not remove ordinary photos/diagrams.
 *  - METHOD_E: Flattened / embedded watermark detection (reports honestly when no removable
 *              object exists; never uses white rectangles or destructive rasterization).
 *
 * Candidate Classifications:
 *  - 'removable'          (High confidence, safe automatic removal)
 *  - 'review'             (Medium confidence, requires explicit user review & confirmation)
 *  - 'embedded'           (Low/structural detection, not safely removable automatically)
 */

import { classifyDocumentSafety, BLOCKED_NOTICE_MESSAGE } from './document-safety.js';

export const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB
export const S2S_MARKER = 'S2S_WATERMARK';

export const FLATTENED_MESSAGE =
  'No safely removable watermark object was identified. The watermark may be embedded in the original page content.';

export function validatePdfBytes(bytes, meta = {}) {
  const maxSize = meta.maxSize ?? MAX_FILE_SIZE_BYTES;
  if (!bytes || !(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    return { valid: false, error: 'The selected file is empty.' };
  }
  if (bytes.byteLength > maxSize) {
    const limitMb = Math.round(maxSize / (1024 * 1024));
    return {
      valid: false,
      error: `File exceeds the maximum allowed size of ${limitMb} MB.`
    };
  }
  if (meta.name && !meta.name.toLowerCase().endsWith('.pdf')) {
    return { valid: false, error: 'Only .pdf files are supported.' };
  }
  const headerLen = Math.min(bytes.byteLength, 1024);
  let headerStr = '';
  for (let i = 0; i < headerLen; i++) {
    headerStr += String.fromCharCode(bytes[i]);
  }
  if (!headerStr.includes('%PDF-')) {
    return {
      valid: false,
      error: 'Invalid PDF file. The file header does not match a valid PDF document.'
    };
  }
  return { valid: true };
}

function pdfStringValue(obj) {
  if (!obj) return '';
  if (typeof obj.decodeText === 'function') {
    try {
      return obj.decodeText();
    } catch {
      // fall through
    }
  }
  if (typeof obj.asString === 'function') {
    return obj.asString();
  }
  if (typeof obj.toString === 'function') {
    return obj.toString().replace(/^\(|\)$/g, '').replace(/^\//, '');
  }
  return String(obj);
}

function nameMatchesWatermark(str) {
  if (!str) return false;
  return /watermark|wm[_-]?layer|draft[_-]?wm|s2s_watermark/i.test(str);
}

function hasS2SMarker(dict, PDFLib) {
  const { PDFName } = PDFLib;
  if (!dict || typeof dict.get !== 'function') return false;
  const markerKeys = ['S2SMarker', 'S2SWatermark', 'NM', 'T', 'Title', 'Contents', 'Subj'];
  for (const key of markerKeys) {
    const val = dict.get(PDFName.of(key));
    if (val && pdfStringValue(val).includes(S2S_MARKER)) {
      return true;
    }
  }
  return false;
}

function lookupIfRef(context, obj) {
  if (!obj) return null;
  if (typeof context.lookup === 'function') {
    try {
      return context.lookup(obj) ?? obj;
    } catch {
      return obj;
    }
  }
  return obj;
}

function inspectOCG(ocDict, context, PDFLib) {
  const { PDFName, PDFDict } = PDFLib;
  const resolved = lookupIfRef(context, ocDict);
  if (!(resolved instanceof PDFDict)) return { isWatermark: false, isS2S: false, label: '' };
  const name = pdfStringValue(resolved.get(PDFName.of('Name')));
  const isS2S = hasS2SMarker(resolved, PDFLib) || name.includes(S2S_MARKER);
  const isWatermark = isS2S || nameMatchesWatermark(name);
  return { isWatermark, isS2S, label: name || 'Watermark Layer' };
}

function readStreamText(stream, PDFLib) {
  if (!stream) return '';
  try {
    if (typeof PDFLib.decodePDFRawStream === 'function' && stream.contents) {
      const decoded = PDFLib.decodePDFRawStream(stream).decode();
      return new TextDecoder('latin1').decode(decoded);
    }
    if (stream.contents) {
      return new TextDecoder('latin1').decode(stream.contents);
    }
  } catch {
    return '';
  }
  return '';
}

function decodeHexPdfString(hex) {
  const clean = hex.replace(/\s+/g, '');
  let out = '';
  for (let i = 0; i + 1 < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), 16);
    if (code >= 32 && code <= 126) out += String.fromCharCode(code);
  }
  return out;
}

/**
 * Extract readable text strings from a BT...ET block (supports both literal (...) and hex <...> strings).
 */
function extractBlockText(blockText) {
  const parts = [];
  const parenRegex = /\(([^()]*)\)\s*Tj/g;
  let m;
  while ((m = parenRegex.exec(blockText)) !== null) {
    parts.push(m[1]);
  }
  const hexRegex = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  while ((m = hexRegex.exec(blockText)) !== null) {
    parts.push(decodeHexPdfString(m[1]));
  }
  const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
  while ((m = tjArrayRegex.exec(blockText)) !== null) {
    const inner = m[1];
    const strRegex = /\(([^()]*)\)/g;
    let s;
    while ((s = strRegex.exec(inner)) !== null) {
      parts.push(s[1]);
    }
    const hexArrRegex = /<([0-9A-Fa-f\s]+)>/g;
    while ((s = hexArrRegex.exec(inner)) !== null) {
      parts.push(decodeHexPdfString(s[1]));
    }
  }
  return parts.join('').replace(/\\\(/g, '(').replace(/\\\)/g, ')').trim();
}

/**
 * Parse BT...ET text blocks in a content stream and analyze rotation, font size, position.
 */
function parseTextBlocks(streamText) {
  const blocks = [];
  const btRegex = /\bBT\b[\s\S]*?\bET\b/g;
  let match;
  let index = 0;
  while ((match = btRegex.exec(streamText)) !== null) {
    const raw = match[0];
    const start = match.index;
    const end = match.index + raw.length;

    // Look at preceding graphics state snippet (up to 160 chars) for /gs or cm
    const preWindow = streamText.slice(Math.max(0, start - 160), start);
    const gsMatch = preWindow.match(/\/([A-Za-z0-9_.-]+)\s+gs\b(?!.*gs\b)/);
    const gsName = gsMatch ? gsMatch[1] : null;

    // Font size from Tf operator
    const tfMatch = raw.match(/\/[A-Za-z0-9_+-]+\s+(-?\d+(?:\.\d+)?)\s+Tf\b/);
    const fontSize = tfMatch ? Math.abs(parseFloat(tfMatch[1])) : 0;

    // Transformation matrix from Tm operator
    const tmMatch = raw.match(
      /(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+Tm\b/
    );
    let rotationDeg = 0;
    let posX = 0;
    let posY = 0;
    if (tmMatch) {
      const a = parseFloat(tmMatch[1]);
      const b = parseFloat(tmMatch[2]);
      posX = Math.round(parseFloat(tmMatch[5]));
      posY = Math.round(parseFloat(tmMatch[6]));
      rotationDeg = Math.round((Math.atan2(b, a) * 180) / Math.PI);
    }

    const text = extractBlockText(raw);
    blocks.push({
      blockIndex: index++,
      start,
      end,
      raw,
      text,
      fontSize,
      rotationDeg,
      posX,
      posY,
      gsName
    });
  }
  return blocks;
}

const VISIBLE_URL_REGEX =
  /(?:https?:\/\/[^\s)<>]+|www\.[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+(?:\/[^\s)<>]*)?|\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b|\b[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.(?:com|net|org|in|edu|gov|io|co)\b(?:\/[^\s)<>]*)?)/i;

function findVisibleUrlInText(text) {
  if (!text) return null;
  const match = text.match(VISIBLE_URL_REGEX);
  return match ? match[0] : null;
}

/**
 * Inspect a PDF document using Methods A–E and classify each candidate with confidence.
 */
export async function detectWatermarks(pdfBytes, PDFLib) {
  const validation = validatePdfBytes(pdfBytes);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  let pdfDoc;
  try {
    pdfDoc = await PDFLib.PDFDocument.load(pdfBytes, {
      ignoreEncryption: false,
      updateMetadata: false
    });
  } catch (err) {
    const msg = String(err?.message || err);
    if (/encrypt/i.test(msg)) {
      throw new Error('This PDF is encrypted or password-protected. Please unlock it with an authorized password first.');
    }
    throw new Error('Unable to parse this PDF. The file may be corrupted or use an unsupported structure.');
  }

  const { PDFName, PDFDict, PDFArray } = PDFLib;
  const context = pdfDoc.context;
  const pages = pdfDoc.getPages();
  const pageReports = [];
  let totalRemovable = 0;
  let totalReview = 0;
  let totalCandidates = 0;
  let totalLinks = 0;
  let pagesWithLinks = 0;
  let totalVisibleUrls = 0;
  let pagesWithVisibleUrls = 0;
  const visibleUrls = [];
  let pagesWithWatermarks = 0;

  const diagnostics = {
    methodsChecked: [
      'METHOD A — PDF Watermark Annotations (/Watermark, /Stamp, S2S_WATERMARK)',
      'METHOD B — Content-Stream Text Watermarks (BT/ET, rotation, font size, opacity, repetition)',
      'METHOD C — Vector Graphics & Form XObject Overlays (/XObject /Form, /OC)',
      'METHOD D — Image XObject Watermark Overlays (/XObject /Image)',
      'METHOD E — Flattened / Embedded Watermark Structure Check'
    ],
    totalAnnotations: 0,
    watermarkAnnotations: 0,
    totalFormXObjects: 0,
    totalImageXObjects: 0,
    transparentGStates: 0,
    rotatedTextBlocks: 0,
    repeatedImageXObjects: 0,
    findings: [],
    failureReason: ''
  };

  // First pass: collect text block frequency across pages and image XObject frequency
  const textPageFrequency = new Map();
  const imageNamePageCount = new Map();
  const pageStreamCache = [];
  const pageTransparentGS = [];

  for (let i = 0; i < pages.length; i++) {
    const node = pages[i].node;
    const resources = lookupIfRef(context, node.get(PDFName.of('Resources')));
    const transGS = new Set();

    if (resources instanceof PDFDict) {
      const extGState = lookupIfRef(context, resources.get(PDFName.of('ExtGState')));
      if (extGState instanceof PDFDict) {
        for (const [gsKey, gsRef] of extGState.entries()) {
          const gsDict = lookupIfRef(context, gsRef);
          if (!(gsDict instanceof PDFDict)) continue;
          const ca = gsDict.get(PDFName.of('ca'));
          const CA = gsDict.get(PDFName.of('CA'));
          const caVal = ca && typeof ca.asNumber === 'function' ? ca.asNumber() : 1;
          const CAVal = CA && typeof CA.asNumber === 'function' ? CA.asNumber() : 1;
          if (caVal < 0.9 || CAVal < 0.9) {
            transGS.add(pdfStringValue(gsKey));
            diagnostics.transparentGStates++;
          }
        }
      }

      const xObjects = lookupIfRef(context, resources.get(PDFName.of('XObject')));
      if (xObjects instanceof PDFDict) {
        for (const [keyObj, valObj] of xObjects.entries()) {
          const xObjName = pdfStringValue(keyObj);
          const xObjStream = lookupIfRef(context, valObj);
          const dict = xObjStream?.dict;
          if (!(dict instanceof PDFDict)) continue;
          if (pdfStringValue(dict.get(PDFName.of('Subtype'))) === 'Image') {
            diagnostics.totalImageXObjects++;
            imageNamePageCount.set(xObjName, (imageNamePageCount.get(xObjName) || 0) + 1);
          }
        }
      }
    }
    pageTransparentGS.push(transGS);

    const contentsRaw = node.get(PDFName.of('Contents'));
    let combinedText = '';
    if (contentsRaw) {
      const contentsObj = lookupIfRef(context, contentsRaw);
      if (contentsObj instanceof PDFArray) {
        for (let cIdx = 0; cIdx < contentsObj.size(); cIdx++) {
          combinedText += readStreamText(lookupIfRef(context, contentsObj.get(cIdx)), PDFLib) + '\n';
        }
      } else {
        combinedText = readStreamText(contentsObj, PDFLib);
      }
    }
    const textBlocks = parseTextBlocks(combinedText);
    const seenOnPage = new Set();
    for (const blk of textBlocks) {
      if (blk.text && blk.text.length >= 2) {
        const norm = blk.text.toLowerCase();
        if (!seenOnPage.has(norm)) {
          seenOnPage.add(norm);
          textPageFrequency.set(norm, (textPageFrequency.get(norm) || 0) + 1);
        }
      }
    }
    pageStreamCache.push({ combinedText, textBlocks });
  }

  for (const count of imageNamePageCount.values()) {
    if (pages.length > 1 && count >= Math.ceil(pages.length * 0.6)) {
      diagnostics.repeatedImageXObjects++;
    }
  }

  // Second pass: build per-page candidate reports
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const { width, height } = page.getSize();
    const rotation = page.getRotation().angle;
    const node = page.node;
    const elements = [];

    // METHOD A — Annotations (also count clickable /Link annotations across every page)
    let pageLinkCount = 0;
    const annots = lookupIfRef(context, node.get(PDFName.of('Annots')));
    if (annots instanceof PDFArray) {
      diagnostics.totalAnnotations += annots.size();
      for (let aIdx = 0; aIdx < annots.size(); aIdx++) {
        const annot = lookupIfRef(context, annots.get(aIdx));
        if (!(annot instanceof PDFDict)) continue;

        const subtype = pdfStringValue(annot.get(PDFName.of('Subtype')));
        if (subtype === 'Link') {
          pageLinkCount++;
          continue;
        }
        const contents = pdfStringValue(annot.get(PDFName.of('Contents')));
        const title = pdfStringValue(annot.get(PDFName.of('T')));
        const nm = pdfStringValue(annot.get(PDFName.of('NM')));
        const isS2S = hasS2SMarker(annot, PDFLib);
        const isWatermarkSubtype = subtype === 'Watermark';
        const isWatermarkStamp =
          subtype === 'Stamp' && (isS2S || nameMatchesWatermark(contents) || nameMatchesWatermark(title) || nameMatchesWatermark(nm));

        if (isS2S || isWatermarkSubtype || isWatermarkStamp) {
          diagnostics.watermarkAnnotations++;
          const label = contents || title || nm || `${subtype} Annotation`;
          elements.push({
            id: `p${i}-annot-${aIdx}`,
            pageIndex: i,
            pageNumber: i + 1,
            method: 'METHOD_A',
            type: isS2S ? 'TYPE_C' : 'TYPE_A',
            typeLabel: isS2S ? 'Method A • S2S Watermark' : 'Method A • Watermark Annotation',
            classification: 'removable',
            confidence: 98,
            kind: 'annotation',
            annotIndex: aIdx,
            position: 'Page overlay',
            rotation: 0,
            transparency: 'Annotation',
            label: label.length > 44 ? label.slice(0, 41) + '...' : label,
            detail: `Annotation subtype: /${subtype}`,
            safeToRemove: true
          });
        }
      }
    }

    // METHOD C & D — Form XObjects and Image XObjects
    const resources = lookupIfRef(context, node.get(PDFName.of('Resources')));
    if (resources instanceof PDFDict) {
      const xObjects = lookupIfRef(context, resources.get(PDFName.of('XObject')));
      if (xObjects instanceof PDFDict) {
        for (const [keyObj, valObj] of xObjects.entries()) {
          const xObjName = pdfStringValue(keyObj);
          const xObjStream = lookupIfRef(context, valObj);
          const dict = xObjStream?.dict;
          if (!(dict instanceof PDFDict)) continue;

          const subtype = pdfStringValue(dict.get(PDFName.of('Subtype')));
          const isS2S = hasS2SMarker(dict, PDFLib) || xObjName.includes(S2S_MARKER);
          const isNamedWm = nameMatchesWatermark(xObjName);

          if (subtype === 'Form') {
            diagnostics.totalFormXObjects++;
            const oc = dict.get(PDFName.of('OC'));
            const ocInfo = oc ? inspectOCG(oc, context, PDFLib) : { isWatermark: false, isS2S: false, label: '' };
            if (isS2S || ocInfo.isS2S || ocInfo.isWatermark || isNamedWm) {
              elements.push({
                id: `p${i}-xobj-${xObjName}`,
                pageIndex: i,
                pageNumber: i + 1,
                method: 'METHOD_C',
                type: isS2S || ocInfo.isS2S ? 'TYPE_C' : 'TYPE_B',
                typeLabel: isS2S || ocInfo.isS2S ? 'Method C • S2S Overlay' : 'Method C • Vector/Form Overlay',
                classification: 'removable',
                confidence: isS2S || ocInfo.isS2S ? 96 : 86,
                kind: 'xobject',
                xObjectKey: xObjName,
                position: 'Form XObject',
                rotation: 0,
                transparency: 'Overlay',
                label: ocInfo.label || xObjName,
                detail: ocInfo.isWatermark
                  ? `Overlay Form XObject /${xObjName} (Layer: ${ocInfo.label})`
                  : `Overlay Form XObject /${xObjName}`,
                safeToRemove: true
              });
            }
          } else if (subtype === 'Image' && (isS2S || isNamedWm)) {
            elements.push({
              id: `p${i}-img-${xObjName}`,
              pageIndex: i,
              pageNumber: i + 1,
              method: 'METHOD_D',
              type: isS2S ? 'TYPE_C' : 'TYPE_D_IMG',
              typeLabel: 'Method D • Image Watermark',
              classification: isS2S ? 'removable' : 'review',
              confidence: isS2S ? 95 : 75,
              kind: 'xobject',
              xObjectKey: xObjName,
              position: 'Image XObject',
              rotation: 0,
              transparency: 'Overlay',
              label: xObjName,
              detail: `Image XObject /${xObjName} tagged/named as watermark`,
              safeToRemove: true
            });
          }
        }
      }
    }

    // METHOD B — Content-stream text watermark candidates + Visible URL text detection
    const { textBlocks } = pageStreamCache[i];
    const transGS = pageTransparentGS[i];
    let pageVisibleUrlCount = 0;
    for (const blk of textBlocks) {
      const matchedUrl = findVisibleUrlInText(blk.text);
      if (matchedUrl) {
        pageVisibleUrlCount++;
        visibleUrls.push({
          id: `p${i}-url-${blk.blockIndex}`,
          pageIndex: i,
          pageNumber: i + 1,
          text: matchedUrl,
          fullText: blk.text.length > 60 ? blk.text.slice(0, 57) + '...' : blk.text,
          blockRaw: blk.raw,
          position: `(${blk.posX}, ${blk.posY})`
        });
      }
      const isRotated = Math.abs(blk.rotationDeg) >= 10 && Math.abs(blk.rotationDeg) <= 170;
      const isLarge = blk.fontSize >= 28;
      const isTransparent = blk.gsName ? transGS.has(blk.gsName) : false;
      const repeatCount = blk.text ? textPageFrequency.get(blk.text.toLowerCase()) || 1 : 1;
      const isRepeatedAcrossPages = pages.length > 1 && repeatCount >= Math.max(2, Math.ceil(pages.length * 0.5));
      const looksLikeWmWord = /watermark|confidential|draft|sample|copy|do not distribute/i.test(blk.text);

      if (isRotated) diagnostics.rotatedTextBlocks++;

      // Score candidate confidence without flagging ordinary rotated labels/text
      let score = 0;
      const signals = [];
      if (isRotated) { score += 30; signals.push(`rotated ${blk.rotationDeg}°`); }
      if (isLarge) { score += 25; signals.push(`large font ${blk.fontSize}pt`); }
      if (isTransparent) { score += 30; signals.push('semi-transparent'); }
      if (isRepeatedAcrossPages) { score += 25; signals.push(`repeated on ${repeatCount}/${pages.length} pages`); }
      if (looksLikeWmWord) { score += 20; signals.push('watermark keyword'); }

      // Require at least 2 strong signals (score >= 50) to classify as a candidate for user review
      if (score >= 50 && blk.text) {
        const confidence = Math.min(92, score);
        elements.push({
          id: `p${i}-txt-${blk.blockIndex}`,
          pageIndex: i,
          pageNumber: i + 1,
          method: 'METHOD_B',
          type: 'TYPE_B_TEXT',
          typeLabel: 'Method B • Text Watermark (Review)',
          classification: 'review',
          confidence,
          kind: 'textblock',
          blockRaw: blk.raw,
          position: `(${blk.posX}, ${blk.posY})`,
          rotation: blk.rotationDeg,
          transparency: isTransparent ? 'Semi-transparent' : 'Opaque',
          label: blk.text.length > 40 ? blk.text.slice(0, 37) + '...' : blk.text,
          detail: `Content-stream text (${signals.join(', ')})`,
          safeToRemove: true
        });
      }
    }

    if (pageLinkCount > 0) {
      totalLinks += pageLinkCount;
      pagesWithLinks++;
    }
    if (pageVisibleUrlCount > 0) {
      totalVisibleUrls += pageVisibleUrlCount;
      pagesWithVisibleUrls++;
    }

    if (elements.length > 0) {
      pagesWithWatermarks++;
      totalCandidates += elements.length;
      totalRemovable += elements.filter((e) => e.classification === 'removable').length;
      totalReview += elements.filter((e) => e.classification === 'review').length;
    }

    pageReports.push({
      pageIndex: i,
      pageNumber: i + 1,
      width,
      height,
      rotation,
      linkCount: pageLinkCount,
      elements
    });
  }

  // Diagnostic findings summary
  if (diagnostics.totalAnnotations > 0) {
    diagnostics.findings.push(
      `Annotations: ${diagnostics.totalAnnotations} total (${diagnostics.watermarkAnnotations} watermark).`
    );
  }
  if (diagnostics.totalFormXObjects > 0) {
    diagnostics.findings.push(`Form XObjects: ${diagnostics.totalFormXObjects} found.`);
  }
  if (diagnostics.totalImageXObjects > 0) {
    diagnostics.findings.push(
      `Image XObjects: ${diagnostics.totalImageXObjects} found` +
        (diagnostics.repeatedImageXObjects > 0 ? ` (${diagnostics.repeatedImageXObjects} repeated across pages).` : '.')
    );
  }
  if (diagnostics.transparentGStates > 0) {
    diagnostics.findings.push(`Transparency states (/ExtGState ca/CA < 0.9): ${diagnostics.transparentGStates}.`);
  }
  if (diagnostics.rotatedTextBlocks > 0) {
    diagnostics.findings.push(`Rotated text blocks in content streams: ${diagnostics.rotatedTextBlocks}.`);
  }
  if (diagnostics.findings.length === 0) {
    diagnostics.findings.push('No watermark annotations, overlay XObjects, or rotated text watermark candidates detected.');
  }

  const hasFlattenedNotice = totalCandidates === 0;
  if (hasFlattenedNotice) {
    if (diagnostics.repeatedImageXObjects > 0) {
      diagnostics.failureReason =
        'One or more images repeat across pages without watermark metadata. They cannot be safely distinguished from legitimate headers, logos, or page backgrounds.';
    } else {
      diagnostics.failureReason =
        'No /Watermark annotation, S2S_WATERMARK marker, labeled overlay object, or high-confidence text watermark block was found. The watermark may be flattened into page content or rasterized.';
    }
  }

  return {
    pageCount: pages.length,
    pages: pageReports,
    totalCandidates,
    totalRemovable,
    totalReview,
    totalLinks,
    pagesWithLinks,
    visibleUrls,
    totalVisibleUrls,
    pagesWithVisibleUrls,
    pagesWithWatermarks,
    hasFlattenedNotice,
    diagnostics,
    message: hasFlattenedNotice
      ? FLATTENED_MESSAGE
      : `Found ${totalCandidates} candidate${totalCandidates === 1 ? '' : 's'} (${totalRemovable} high-confidence removable, ${totalReview} requiring user review) across ${pagesWithWatermarks} page${pagesWithWatermarks === 1 ? '' : 's'}.`
  };
}

/**
 * Safely remove only the selected watermark elements (Methods A, B, C, D)
 * and optionally all clickable hyperlink annotations (/Subtype /Link).
 * Preserves all unrelated text, images, diagrams, page dimensions, rotation, and metadata.
 */
export async function removeSelectedWatermarks(pdfBytes, selectedElementIds, PDFLib, options = {}) {
  // Hard security gate — cannot be bypassed by UI confirmation or direct caller options
  const safety = await classifyDocumentSafety(pdfBytes, PDFLib, { fileName: options.fileName });
  if (safety.blocked || !safety.allowRemoval) {
    throw new Error(BLOCKED_NOTICE_MESSAGE);
  }

  const removeAllLinks = Boolean(options.removeAllLinks);
  const removeVisibleUrlIds =
    options.removeVisibleUrlIds instanceof Set
      ? options.removeVisibleUrlIds
      : new Set(options.removeVisibleUrlIds || []);
  const selected =
    selectedElementIds instanceof Set ? selectedElementIds : new Set(selectedElementIds || []);

  if (selected.size === 0 && !removeAllLinks && removeVisibleUrlIds.size === 0) {
    throw new Error('Select at least one watermark element, clickable link option, or visible URL to remove.');
  }

  const report = await detectWatermarks(pdfBytes, PDFLib);
  if (selected.size > 0 && report.totalCandidates === 0 && !removeAllLinks && removeVisibleUrlIds.size === 0) {
    throw new Error(FLATTENED_MESSAGE);
  }

  const pdfDoc = await PDFLib.PDFDocument.load(pdfBytes, {
    ignoreEncryption: false,
    updateMetadata: false
  });
  const { PDFName, PDFDict, PDFArray } = PDFLib;
  const context = pdfDoc.context;
  const pages = pdfDoc.getPages();

  let removedCount = 0;
  let linksRemoved = 0;
  let visibleUrlsRemoved = 0;
  let pagesWithLinksRemoved = 0;
  let failedCount = 0;
  let pagesModified = 0;

  for (const pageReport of report.pages) {
    const toRemove = pageReport.elements.filter((el) => selected.has(el.id));
    const page = pages[pageReport.pageIndex];
    const node = page.node;
    let pageChanged = false;

    // 1. METHOD A — Selected watermark annotations AND optional /Subtype /Link removal
    const annotIndicesSet = new Set(
      toRemove.filter((el) => el.kind === 'annotation').map((el) => el.annotIndex)
    );
    const annots = lookupIfRef(context, node.get(PDFName.of('Annots')));
    let pageLinksRemoved = 0;

    if (annots instanceof PDFArray && (annotIndicesSet.size > 0 || removeAllLinks)) {
      if (removeAllLinks) {
        for (let aIdx = 0; aIdx < annots.size(); aIdx++) {
          const annot = lookupIfRef(context, annots.get(aIdx));
          if (!(annot instanceof PDFDict)) continue;
          if (pdfStringValue(annot.get(PDFName.of('Subtype'))) === 'Link') {
            annotIndicesSet.add(aIdx);
            pageLinksRemoved++;
          }
        }
      }

      const sortedIndices = Array.from(annotIndicesSet).sort((a, b) => b - a);
      for (const aIdx of sortedIndices) {
        if (aIdx >= 0 && aIdx < annots.size()) {
          annots.remove(aIdx);
          pageChanged = true;
        }
      }
      if (annots.size() === 0) {
        node.delete(PDFName.of('Annots'));
      }
      const wmAnnotRemoved = sortedIndices.length - pageLinksRemoved;
      if (wmAnnotRemoved > 0) removedCount += wmAnnotRemoved;
      if (pageLinksRemoved > 0) {
        linksRemoved += pageLinksRemoved;
        pagesWithLinksRemoved++;
      }
    }

    const pageVisibleUrlsToRemove = report.visibleUrls.filter(
      (u) => u.pageIndex === pageReport.pageIndex && removeVisibleUrlIds.has(u.id)
    );
    if (toRemove.length === 0 && pageVisibleUrlsToRemove.length === 0 && !pageChanged) continue;

    // 2. METHOD C & D — Form/Image XObjects
    const xObjectKeys = toRemove
      .filter((el) => el.kind === 'xobject')
      .map((el) => el.xObjectKey);

    if (xObjectKeys.length > 0) {
      const resources = lookupIfRef(context, node.get(PDFName.of('Resources')));
      if (resources instanceof PDFDict) {
        const xObjects = lookupIfRef(context, resources.get(PDFName.of('XObject')));
        if (xObjects instanceof PDFDict) {
          for (const key of xObjectKeys) {
            const pdfKey = PDFName.of(key);
            if (xObjects.has(pdfKey)) {
              xObjects.delete(pdfKey);
              removedCount++;
              pageChanged = true;
            }
          }
        }
      }
    }

    // 3. METHOD B — Exact BT...ET content-stream text blocks (watermarks + selected visible URLs)
    const textBlocksToRemove = toRemove.filter((el) => el.kind === 'textblock');
    const allBlocksToRemove = [
      ...textBlocksToRemove.map((el) => ({ blockRaw: el.blockRaw, kind: 'watermark' })),
      ...pageVisibleUrlsToRemove.map((u) => ({ blockRaw: u.blockRaw, kind: 'visibleUrl' }))
    ];
    if (allBlocksToRemove.length > 0) {
      const contentsRaw = node.get(PDFName.of('Contents'));
      const contentsObj = lookupIfRef(context, contentsRaw);
      const streamList =
        contentsObj instanceof PDFArray
          ? Array.from({ length: contentsObj.size() }, (_, idx) => lookupIfRef(context, contentsObj.get(idx)))
          : contentsObj
            ? [contentsObj]
            : [];

      let streamModified = false;
      const newStreamRefs = [];

      for (const stream of streamList) {
        let text = readStreamText(stream, PDFLib);
        if (!text) {
          failedCount += allBlocksToRemove.length;
          continue;
        }
        let changedThisStream = false;
        for (const item of allBlocksToRemove) {
          if (item.blockRaw && text.includes(item.blockRaw)) {
            text = text.replace(item.blockRaw, '');
            if (item.kind === 'visibleUrl') {
              visibleUrlsRemoved++;
            } else {
              removedCount++;
            }
            changedThisStream = true;
            pageChanged = true;
          }
        }
        if (changedThisStream) {
          streamModified = true;
          const bytes = new TextEncoder().encode(text);
          const newStream = context.flateStream(bytes);
          newStreamRefs.push(context.register(newStream));
        } else {
          newStreamRefs.push(context.register(stream));
        }
      }

      if (streamModified && newStreamRefs.length > 0) {
        node.set(
          PDFName.of('Contents'),
          newStreamRefs.length === 1 ? newStreamRefs[0] : context.obj(newStreamRefs)
        );
      }
    }

    if (pageChanged) {
      pagesModified++;
    }
  }

  if (removedCount === 0 && linksRemoved === 0 && visibleUrlsRemoved === 0) {
    throw new Error('No matching removable watermark elements, clickable links, or visible URLs were found.');
  }

  const outputBytes = await pdfDoc.save({ useObjectStreams: true });
  return {
    bytes: outputBytes,
    removedCount,
    linksRemoved,
    visibleUrlsRemoved,
    pagesWithLinksRemoved,
    failedCount,
    pagesProcessed: pages.length,
    pagesModified,
    pagesUnchanged: pages.length - pagesModified
  };
}

export function buildOutputFilename(originalName) {
  const safeName = (originalName || 'document.pdf').replace(/\.pdf$/i, '');
  return `${safeName}_watermark_removed.pdf`;
}

export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
