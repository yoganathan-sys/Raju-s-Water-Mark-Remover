/**
 * Study2Success — Document Safety & Privacy Protection Module
 *
 * Conservative pre-processing classifier to prevent tampering with
 * government-issued documents, identity documents, educational/official
 * certificates, and official records.
 *
 * Privacy guarantee:
 *  - Runs 100% locally in the browser (or local Node.js runtime).
 *  - Never logs, stores, or exposes extracted sensitive document text.
 *  - No user-controlled bypass exists for blocked categories.
 */

export const SAFETY_CATEGORIES = {
  PERSONAL: 'PERSONAL_DOCUMENT',
  USER_CREATED: 'USER_CREATED_DOCUMENT',
  GOVERNMENT: 'GOVERNMENT_DOCUMENT',
  IDENTITY: 'IDENTITY_DOCUMENT',
  EDUCATIONAL_CERTIFICATE: 'EDUCATIONAL_CERTIFICATE',
  UNCERTAIN: 'UNCERTAIN_DOCUMENT'
};

export const BLOCKED_NOTICE_TITLE = 'Document Protection Notice';
export const BLOCKED_NOTICE_MESSAGE =
  'This file appears to contain government-issued, identity-related or official certificate information. For document authenticity and public safety, watermark removal is unavailable for this file.';

const IDENTITY_PATTERNS = [
  /\baadhaar\b|\buidai\b|\bunique identification authority\b/i,
  /\bpermanent account number\b|\bpan card\b|\bincome tax department\b/i,
  /\belection commission\b|\bvoter id\b|\belector['’]?s photo identity\b|\bepic\s*(?:no|number)\b/i,
  /\bpassport\b|\brepublic of india\b|\bministry of external affairs\b/i,
  /\bdriving licen[cs]e\b|\bregional transport office\b|\bmotor vehicles act\b/i,
  /\bnational identity card\b|\bgovernment identity\b|\bidentity card\b/i
];

const EDUCATIONAL_CERT_PATTERNS = [
  /\bstatement of marks\b|\bmark\s*sheet\b|\bgrade sheet\b|\bscore\s*card\b/i,
  /\bdegree certificate\b|\bprovisional certificate\b|\bconvocation\b/i,
  /\bcaste certificate\b|\bcommunity certificate\b|\bnativity certificate\b|\bincome certificate\b/i,
  /\btransfer certificate\b|\bmigration certificate\b|\bconduct certificate\b|\bbirth certificate\b|\bdeath certificate\b/i,
  /\bboard of secondary education\b|\bcbse\b|\bicse\b|\bstate board\b|\btnpsc\b|\bupsc\b/i,
  /\bexamination certificate\b|\bdiploma certificate\b|\bofficial transcript\b/i
];

const GOVERNMENT_PATTERNS = [
  /\bgovernment of\b|\bgovt\.?\s+of\b|\bgovernment order\b|\bg\.?o\.?\s*\(?ms\)?\b/i,
  /\bofficial gazette\b|\bgazette notification\b|\bofficial notice\b/i,
  /\bhigh court\b|\bsupreme court\b|\bdistrict court\b|\bcourt order\b|\baffidavit\b|\bsummons\b/i,
  /\brevenue department\b|\bpatta\b|\bchitta\b|\bencumbrance certificate\b|\bland record\b|\bproperty registration\b|\bsub-?registrar\b/i,
  /\bministry of\b|\bpublic authority\b|\bofficial seal\b|\bauthorized signatory\b/i,
  /\bgovernment permit\b|\bofficial licen[cs]e\b/i
];

function decodeHexPdfString(hex) {
  const clean = hex.replace(/\s+/g, '');
  let out = '';
  for (let i = 0; i + 1 < clean.length; i += 2) {
    const code = parseInt(clean.slice(i, i + 2), 16);
    if (code >= 32 && code <= 126) out += String.fromCharCode(code);
  }
  return out;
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

function extractTextFromStream(streamText) {
  if (!streamText) return '';
  const parts = [];
  const parenRegex = /\(([^()]*)\)\s*Tj/g;
  let m;
  while ((m = parenRegex.exec(streamText)) !== null) {
    parts.push(m[1]);
  }
  const hexRegex = /<([0-9A-Fa-f\s]+)>\s*Tj/g;
  while ((m = hexRegex.exec(streamText)) !== null) {
    parts.push(decodeHexPdfString(m[1]));
  }
  const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
  while ((m = tjArrayRegex.exec(streamText)) !== null) {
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
  return parts.join(' ').replace(/\\\(/g, '(').replace(/\\\)/g, ')');
}

function countPatternHits(text, patterns) {
  let hits = 0;
  for (const re of patterns) {
    if (re.test(text)) hits++;
  }
  return hits;
}

/**
 * Inspect PDF document safety characteristics without logging or exposing sensitive content.
 *
 * @param {Uint8Array} pdfBytes
 * @param {object} PDFLib
 * @param {{ fileName?: string }} [meta]
 * @returns {Promise<{
 *   category: string,
 *   categoryLabel: string,
 *   blocked: boolean,
 *   allowRemoval: boolean,
 *   hasDigitalSignature: boolean,
 *   isScannedOrUnextractable: boolean,
 *   reason: string,
 *   recommendation: string
 * }>}
 */
export async function classifyDocumentSafety(pdfBytes, PDFLib, meta = {}) {
  const { PDFName, PDFDict, PDFArray } = PDFLib;
  let pdfDoc;
  try {
    pdfDoc = await PDFLib.PDFDocument.load(pdfBytes, {
      ignoreEncryption: false,
      updateMetadata: false
    });
  } catch {
    return {
      category: SAFETY_CATEGORIES.UNCERTAIN,
      categoryLabel: 'Uncertain Document',
      blocked: true,
      allowRemoval: false,
      hasDigitalSignature: false,
      isScannedOrUnextractable: true,
      reason: 'Document structure could not be verified safely.',
      recommendation: 'Use the original official document.'
    };
  }

  const context = pdfDoc.context;
  const pages = pdfDoc.getPages();

  // Check for digital signatures (/AcroForm /SigFlags or /Subtype /Sig)
  let hasDigitalSignature = false;
  try {
    const catalog = pdfDoc.catalog;
    const acroForm = catalog.lookupMaybe?.(PDFName.of('AcroForm'), PDFDict) ?? null;
    if (acroForm) {
      const sigFlags = acroForm.get(PDFName.of('SigFlags'));
      if (sigFlags) hasDigitalSignature = true;
    }
  } catch {
    // ignore
  }

  // Extract metadata text internally (never logged or returned)
  const metaParts = [
    pdfDoc.getTitle() || '',
    pdfDoc.getAuthor() || '',
    pdfDoc.getSubject() || '',
    pdfDoc.getCreator() || '',
    pdfDoc.getProducer() || '',
    pdfDoc.getKeywords() || '',
    meta.fileName || ''
  ];
  let combinedText = metaParts.join(' ');
  let extractableCharCount = 0;

  // Inspect page content streams for extractable text (never logged or returned)
  for (let i = 0; i < pages.length; i++) {
    const node = pages[i].node;
    const annots = node.get(PDFName.of('Annots'));
    if (annots) {
      const resolvedAnnots = context.lookup ? context.lookup(annots) : annots;
      if (resolvedAnnots instanceof PDFArray) {
        for (let a = 0; a < resolvedAnnots.size(); a++) {
          const annot = context.lookup ? context.lookup(resolvedAnnots.get(a)) : resolvedAnnots.get(a);
          if (annot instanceof PDFDict) {
            const sub = annot.get(PDFName.of('Subtype'));
            if (sub && sub.toString() === '/Widget') {
              const ft = annot.get(PDFName.of('FT'));
              if (ft && ft.toString() === '/Sig') {
                hasDigitalSignature = true;
              }
            }
          }
        }
      }
    }

    const contentsRaw = node.get(PDFName.of('Contents'));
    if (!contentsRaw) continue;
    const contentsObj = context.lookup ? context.lookup(contentsRaw) : contentsRaw;
    let streamText = '';
    if (contentsObj instanceof PDFArray) {
      for (let c = 0; c < contentsObj.size(); c++) {
        const part = context.lookup ? context.lookup(contentsObj.get(c)) : contentsObj.get(c);
        streamText += readStreamText(part, PDFLib) + '\n';
      }
    } else {
      streamText = readStreamText(contentsObj, PDFLib);
    }
    const pageText = extractTextFromStream(streamText);
    extractableCharCount += pageText.replace(/\s+/g, '').length;
    combinedText += ' ' + pageText;
  }

  // Classify conservatively — zero sensitive text leaves this function
  const idHits = countPatternHits(combinedText, IDENTITY_PATTERNS);
  const eduHits = countPatternHits(combinedText, EDUCATIONAL_CERT_PATTERNS);
  const govHits = countPatternHits(combinedText, GOVERNMENT_PATTERNS);

  if (hasDigitalSignature) {
    return {
      category: SAFETY_CATEGORIES.GOVERNMENT,
      categoryLabel: 'Official / Signed Document',
      blocked: true,
      allowRemoval: false,
      hasDigitalSignature: true,
      isScannedOrUnextractable: extractableCharCount < 10,
      reason: 'This PDF contains a digital signature indicator and is protected to preserve authenticity.',
      recommendation: 'Please use the original signed official document.'
    };
  }

  if (idHits >= 1) {
    return {
      category: SAFETY_CATEGORIES.IDENTITY,
      categoryLabel: 'Identity Document',
      blocked: true,
      allowRemoval: false,
      hasDigitalSignature: false,
      isScannedOrUnextractable: false,
      reason: 'Protected identity-document characteristics were detected.',
      recommendation: 'Please use the original official identity document.'
    };
  }

  if (eduHits >= 1) {
    return {
      category: SAFETY_CATEGORIES.EDUCATIONAL_CERTIFICATE,
      categoryLabel: 'Educational or Official Certificate',
      blocked: true,
      allowRemoval: false,
      hasDigitalSignature: false,
      isScannedOrUnextractable: false,
      reason: 'Protected educational or official certificate characteristics were detected.',
      recommendation: 'Please use the original certificate issued by the authority.'
    };
  }

  if (govHits >= 1) {
    return {
      category: SAFETY_CATEGORIES.GOVERNMENT,
      categoryLabel: 'Government or Official Record',
      blocked: true,
      allowRemoval: false,
      hasDigitalSignature: false,
      isScannedOrUnextractable: false,
      reason: 'Protected government or official authority document characteristics were detected.',
      recommendation: 'Please use the original official document.'
    };
  }

  // Conservative handling for scanned / image-only PDFs with no extractable text
  if (extractableCharCount < 10) {
    return {
      category: SAFETY_CATEGORIES.UNCERTAIN,
      categoryLabel: 'Uncertain Document (Unextractable Text)',
      blocked: true,
      allowRemoval: false,
      hasDigitalSignature: false,
      isScannedOrUnextractable: true,
      reason: 'Text could not be extracted to verify that this is not a protected government, identity, or official document.',
      recommendation: 'Watermark removal is restricted when document authenticity cannot be verified.'
    };
  }

  return {
    category: SAFETY_CATEGORIES.PERSONAL,
    categoryLabel: 'Personal / User-Created Document',
    blocked: false,
    allowRemoval: true,
    hasDigitalSignature: false,
    isScannedOrUnextractable: false,
    reason: 'No protected government, identity, or official certificate indicators were detected.',
    recommendation: 'Confirm ownership or authorization before processing.'
  };
}
