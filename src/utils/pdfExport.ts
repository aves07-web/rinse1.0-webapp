import { jsPDF } from 'jspdf';
import { AppSettings, Invoice } from '../types/erp';
import {
  MAX_EXPORT_BYTES,
  MIN_EXPORT_BYTES,
  renderInvoicePageCanvases,
  TARGET_EXPORT_BYTES,
} from './invoiceImageExport';

export interface PdfExportResult {
  fileName: string;
  bytes: number;
}

function buildPdfFromCanvases(
  pageCanvases: HTMLCanvasElement[],
  jpegQuality: number
): { doc: jsPDF; bytes: number } {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  pageCanvases.forEach((canvas, idx) => {
    if (idx > 0) doc.addPage();
    const imgData = canvas.toDataURL('image/jpeg', jpegQuality);
    doc.addImage(imgData, 'JPEG', 0, 0, 210, 297, undefined, 'FAST');
  });

  const blob = doc.output('blob');
  return { doc, bytes: blob.size };
}

/**
 * Generates an A4 PDF matching the crisp upgraded invoice typography and live-lookup QR code,
 * dynamically tuning canvas DPI & JPEG quality so exported file sizes target ~950 KB within 300 KB – 1.2 MB.
 */
export async function exportInvoiceToA4Pdf(
  invoice: Invoice,
  settings: AppSettings
): Promise<PdfExportResult> {
  const fileName = `${invoice.id}.pdf`;

  let best: { doc: jsPDF; bytes: number } | null = null;
  const pickBest = (candidate: { doc: jsPDF; bytes: number }) => {
    if (!best) {
      best = candidate;
      return;
    }
    const inBest = best.bytes >= MIN_EXPORT_BYTES && best.bytes <= MAX_EXPORT_BYTES;
    const inCand = candidate.bytes >= MIN_EXPORT_BYTES && candidate.bytes <= MAX_EXPORT_BYTES;
    if (inCand && !inBest) {
      best = candidate;
      return;
    }
    if (inCand && inBest) {
      if (Math.abs(candidate.bytes - TARGET_EXPORT_BYTES) < Math.abs(best.bytes - TARGET_EXPORT_BYTES)) {
        best = candidate;
      }
      return;
    }
    if (!inBest) {
      if (candidate.bytes <= MAX_EXPORT_BYTES && best.bytes > MAX_EXPORT_BYTES) {
        best = candidate;
      } else if (
        Math.abs(candidate.bytes - TARGET_EXPORT_BYTES) < Math.abs(best.bytes - TARGET_EXPORT_BYTES)
      ) {
        best = candidate;
      }
    }
  };

  const baseCanvases = await renderInvoicePageCanvases(invoice, settings, 2.2);
  for (const q of [0.95, 0.9, 0.84, 0.76, 0.66]) {
    const attempt = buildPdfFromCanvases(baseCanvases, q);
    pickBest(attempt);
    if (attempt.bytes >= MIN_EXPORT_BYTES && attempt.bytes <= MAX_EXPORT_BYTES && attempt.bytes <= TARGET_EXPORT_BYTES + 120_000) {
      break;
    }
    if (attempt.bytes < MIN_EXPORT_BYTES) break;
  }

  // If sparse single-page invoice fell below 300 KB, bump render scale for crisp ultra-HD print resolution
  if (best && (best as { doc: jsPDF; bytes: number }).bytes < MIN_EXPORT_BYTES) {
    const hiCanvases = await renderInvoicePageCanvases(invoice, settings, 3.0);
    for (const q of [0.98, 0.95, 0.9]) {
      const attempt = buildPdfFromCanvases(hiCanvases, q);
      pickBest(attempt);
      if (attempt.bytes >= MIN_EXPORT_BYTES && attempt.bytes <= MAX_EXPORT_BYTES) break;
    }
  }

  // If tall multi-page invoice exceeded 1.2 MB, step down render scale cleanly
  for (const lowScale of [1.65, 1.35, 1.1]) {
    if (!best || (best as { doc: jsPDF; bytes: number }).bytes <= MAX_EXPORT_BYTES) break;
    const lowCanvases = await renderInvoicePageCanvases(invoice, settings, lowScale);
    for (const q of [0.84, 0.72, 0.62]) {
      const attempt = buildPdfFromCanvases(lowCanvases, q);
      pickBest(attempt);
      if (attempt.bytes <= MAX_EXPORT_BYTES) break;
    }
  }

  const finalResult = best!;
  finalResult.doc.save(fileName);
  return { fileName, bytes: finalResult.bytes };
}
