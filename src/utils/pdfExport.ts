import { AppSettings, Invoice } from '../types/erp';
import {
  captureA4InvoiceCanvas,
  type InvoiceCaptureOptions,
  MAX_EXPORT_BYTES,
} from './invoiceImageExport';

export interface PdfExportResult {
  fileName: string;
  bytes: number;
}

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;

function sliceCanvasIntoA4Pages(sourceCanvas: HTMLCanvasElement): HTMLCanvasElement[] {
  const pagePixelHeight = Math.round(sourceCanvas.width * (A4_HEIGHT_MM / A4_WIDTH_MM));
  // Single-page A4 sheet (allow minor 1.5% sub-pixel tolerance)
  if (sourceCanvas.height <= Math.round(pagePixelHeight * 1.015)) {
    return [sourceCanvas];
  }

  const pages: HTMLCanvasElement[] = [];
  let offsetY = 0;
  while (offsetY < sourceCanvas.height) {
    const sliceH = Math.min(pagePixelHeight, sourceCanvas.height - offsetY);
    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = sourceCanvas.width;
    pageCanvas.height = pagePixelHeight;
    const ctx = pageCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
      ctx.drawImage(
        sourceCanvas,
        0,
        offsetY,
        sourceCanvas.width,
        sliceH,
        0,
        0,
        sourceCanvas.width,
        sliceH
      );
    }
    pages.push(pageCanvas);
    offsetY += pagePixelHeight;
  }
  return pages;
}

async function buildPdfFromCanvases(
  pageCanvases: HTMLCanvasElement[],
  jpegQuality: number
): Promise<{ doc: import('jspdf').jsPDF; bytes: number }> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  pageCanvases.forEach((canvas, idx) => {
    if (idx > 0) doc.addPage();
    const imgData = canvas.toDataURL('image/jpeg', jpegQuality);
    doc.addImage(imgData, 'JPEG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM, undefined, 'FAST');
  });

  const blob = doc.output('blob');
  return { doc, bytes: blob.size };
}

/**
 * Generates an A4 PDF by embedding the exact captured 794x1123 html2canvas output
 * into jsPDF (0, 0, 210, 297 mm) so PDF, JPG/PNG, and Preview are 100% pixel-identical.
 */
export async function exportInvoiceToA4Pdf(
  invoice: Invoice,
  settings: AppSettings,
  options: InvoiceCaptureOptions = {}
): Promise<PdfExportResult> {
  const fileName = `${invoice.id}.pdf`;
  const sourceCanvas = await captureA4InvoiceCanvas(invoice, settings, {
    ...options,
    scale: options.scale ?? 2.5,
  });
  const pageCanvases = sliceCanvasIntoA4Pages(sourceCanvas);

  let finalResult = await buildPdfFromCanvases(pageCanvases, 0.94);
  for (const q of [0.9, 0.85, 0.78, 0.7]) {
    if (finalResult.bytes <= MAX_EXPORT_BYTES) break;
    finalResult = await buildPdfFromCanvases(pageCanvases, q);
  }

  finalResult.doc.save(fileName);
  return { fileName, bytes: finalResult.bytes };
}
