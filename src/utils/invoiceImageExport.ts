import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import {
  A4_MIN_HEIGHT_PX,
  A4_WIDTH_PX,
  A4InvoiceDocument,
} from '../components/A4InvoiceDocument';
import { AppSettings, Invoice } from '../types/erp';

export type InvoiceImageFormat = 'png' | 'jpg';

export const MAX_EXPORT_BYTES = 1_150_000; // ~1.1 MB cap
export const TARGET_EXPORT_BYTES = 650_000; // ~400 KB - 1 MB sweet spot

const MAX_CACHE_ENTRIES = 30;

export interface InvoiceCaptureOptions {
  sourceElement?: HTMLElement | null;
  scale?: number;
}

export interface InvoiceImageResult {
  blob: Blob;
  fileName: string;
  bytes: number;
  fromCache: boolean;
  shared?: boolean;
}

const imageCache = new Map<string, { blob: Blob; fileName: string; bytes: number }>();

function buildCacheKey(
  invoice: Invoice,
  settings: AppSettings,
  format: InvoiceImageFormat
): string {
  const linesSig = invoice.lines
    .map(
      (l) =>
        `${l.productName}|${l.serviceName}|${l.quantity}|${l.unitPrice}|${l.discount}|${l.total}`
    )
    .join(';');
  const updatedMarker =
    invoice.updatedAt || `${invoice.issuedAt}:${invoice.dueDate}:${invoice.paidAmount}:${invoice.grandTotal}`;
  const logoSig = (invoice.logoSnapshotDataUrl || settings.companyLogoDataUrl || '').slice(0, 48);
  const logoSize = invoice.logoSizeSnapshot ?? settings.companyLogoSize ?? 'Medium';
  const showBrand = invoice.showBrandNameSnapshot ?? settings.showBrandNameWithLogo ?? true;
  const brandMarker = `${invoice.companyNameSnapshot || settings.companyName}|${invoice.companyAddressSnapshot || settings.companyAddress}|${invoice.companyPhoneSnapshot || settings.companyPhone}|${settings.currencySymbol}|${settings.currencyCode}|${logoSize}|${showBrand}|${logoSig}`;
  const termsSig = invoice.termsAndConditions || settings.invoiceTerms || '';
  return `v4_a4dom::${invoice.id}::${invoice.orderId || ''}::${invoice.customerName}::${invoice.customerPhone}::${invoice.customerAddress}::${updatedMarker}::${format}::${brandMarker}::${termsSig}::${linesSig}`;
}

function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 16);
    }
  });
}

async function waitForImagesAndQr(rootEl: HTMLElement): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 800))]);
    } catch {
      // ignore font readiness error
    }
  }

  const imgs = Array.from(rootEl.querySelectorAll('img'));
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          setTimeout(done, 1500);
        })
    )
  );

  // Wait up to 600ms for QrCanvas useEffect to paint its canvas
  const deadline = Date.now() + 600;
  while (Date.now() < deadline) {
    const qrCanvases = Array.from(rootEl.querySelectorAll('canvas[data-qr-ready]'));
    if (qrCanvases.length === 0 || qrCanvases.every((c) => (c as HTMLCanvasElement).dataset.qrReady === '1')) {
      break;
    }
    await new Promise((r) => setTimeout(r, 25));
  }

  await nextAnimationFrame();
  await nextAnimationFrame();
}

function copyCanvasBitmaps(sourceRoot: HTMLElement, clonedRoot: HTMLElement): void {
  const srcCanvases = Array.from(sourceRoot.querySelectorAll('canvas'));
  const dstCanvases = Array.from(clonedRoot.querySelectorAll('canvas'));
  srcCanvases.forEach((src, index) => {
    const dst = dstCanvases[index];
    if (!dst) return;
    dst.width = src.width;
    dst.height = src.height;
    const ctx = dst.getContext('2d');
    if (ctx) {
      ctx.drawImage(src, 0, 0);
    }
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode invoice image'));
      },
      mimeType,
      quality
    );
  });
}

/**
 * Captures the exact locked 794px x 1123px A4InvoiceDocument into a high-DPI HTMLCanvasElement
 * using html2canvas with transform: none so Preview, PDF, PNG, and JPG are 100% pixel-identical.
 */
export async function captureA4InvoiceCanvas(
  invoice: Invoice,
  settings: AppSettings,
  options: InvoiceCaptureOptions = {}
): Promise<HTMLCanvasElement> {
  const scale = options.scale ?? 2.5;

  const offscreenHost = document.createElement('div');
  offscreenHost.style.position = 'fixed';
  offscreenHost.style.left = '-100000px';
  offscreenHost.style.top = '0';
  offscreenHost.style.width = `${A4_WIDTH_PX}px`;
  offscreenHost.style.margin = '0';
  offscreenHost.style.padding = '0';
  offscreenHost.style.backgroundColor = '#FFFFFF';
  offscreenHost.style.transform = 'none';
  offscreenHost.style.zIndex = '-9999';
  offscreenHost.style.pointerEvents = 'none';
  document.body.appendChild(offscreenHost);

  let reactRoot: ReturnType<typeof createRoot> | null = null;
  let captureNode: HTMLElement | null = null;

  try {
    const sourceEl =
      options.sourceElement &&
      options.sourceElement.isConnected &&
      options.sourceElement.dataset.a4InvoiceId === invoice.id
        ? options.sourceElement
        : null;

    if (sourceEl) {
      await waitForImagesAndQr(sourceEl);
      const cloned = sourceEl.cloneNode(true) as HTMLElement;
      cloned.style.transform = 'none';
      cloned.style.width = `${A4_WIDTH_PX}px`;
      cloned.style.minWidth = `${A4_WIDTH_PX}px`;
      cloned.style.maxWidth = `${A4_WIDTH_PX}px`;
      cloned.style.minHeight = `${A4_MIN_HEIGHT_PX}px`;
      cloned.style.margin = '0';
      cloned.style.border = 'none';
      cloned.style.boxShadow = 'none';
      cloned.style.borderRadius = '0';
      offscreenHost.appendChild(cloned);
      copyCanvasBitmaps(sourceEl, cloned);
      captureNode = cloned;
      await waitForImagesAndQr(cloned);
    } else {
      reactRoot = createRoot(offscreenHost);
      reactRoot.render(createElement(A4InvoiceDocument, { invoice, settings }));
      // Wait for initial React commit before querying mounted node
      await nextAnimationFrame();
      await nextAnimationFrame();
      await waitForImagesAndQr(offscreenHost);
      captureNode =
        (offscreenHost.querySelector('.a4-invoice-sheet') as HTMLElement | null) ||
        (offscreenHost.firstElementChild as HTMLElement | null);
    }

    if (!captureNode) {
      throw new Error('Unable to prepare invoice sheet for capture.');
    }

    const captureHeight = Math.max(A4_MIN_HEIGHT_PX, Math.ceil(captureNode.scrollHeight));
    const { default: html2canvas } = await import('html2canvas');

    const canvas = await html2canvas(captureNode, {
      width: A4_WIDTH_PX,
      height: captureHeight,
      windowWidth: A4_WIDTH_PX,
      windowHeight: captureHeight,
      scale,
      backgroundColor: '#FFFFFF',
      useCORS: true,
      allowTaint: true,
      logging: false,
      scrollX: 0,
      scrollY: 0,
      onclone: (clonedDoc) => {
        clonedDoc.documentElement.classList.remove('dark');
        clonedDoc.documentElement.removeAttribute('data-theme');
        clonedDoc.documentElement.style.background = '#FFFFFF';
        clonedDoc.documentElement.style.backgroundImage = 'none';
        clonedDoc.documentElement.style.color = '#0F172A';
        clonedDoc.body.style.background = '#FFFFFF';
        clonedDoc.body.style.backgroundImage = 'none';
        clonedDoc.body.style.color = '#0F172A';
        clonedDoc.body.style.margin = '0';
        clonedDoc.body.style.padding = '0';
        const resetStyle = clonedDoc.createElement('style');
        resetStyle.textContent = `
          html, body { background: #ffffff !important; background-image: none !important; color: #0f172a !important; }
          .a4-invoice-sheet, .a4-invoice-sheet * {
            --tw-shadow: 0 0 #0000;
            --tw-ring-color: transparent;
            outline-color: #0f172a;
            text-decoration-color: #0f172a;
          }
        `;
        clonedDoc.head.appendChild(resetStyle);
      },
    });

    return canvas;
  } finally {
    if (reactRoot) {
      try {
        reactRoot.unmount();
      } catch {
        // ignore unmount errors
      }
    }
    if (offscreenHost.parentNode) {
      offscreenHost.parentNode.removeChild(offscreenHost);
    }
  }
}

export async function generateInvoiceImageBlob(
  invoice: Invoice,
  settings: AppSettings,
  format: InvoiceImageFormat,
  options: InvoiceCaptureOptions = {}
): Promise<InvoiceImageResult> {
  const key = buildCacheKey(invoice, settings, format);
  const cached = imageCache.get(key);
  if (cached) {
    return { ...cached, fromCache: true };
  }

  const ext = format === 'jpg' ? 'jpg' : 'png';
  const mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const fileName = `${invoice.id}.${ext}`;

  let finalBlob: Blob;

  if (format === 'jpg') {
    const canvas = await captureA4InvoiceCanvas(invoice, settings, {
      ...options,
      scale: options.scale ?? 2.5,
    });
    let chosen = await canvasToBlob(canvas, mimeType, 0.94);
    for (const q of [0.9, 0.85, 0.78]) {
      if (chosen.size <= MAX_EXPORT_BYTES) break;
      chosen = await canvasToBlob(canvas, mimeType, q);
    }
    finalBlob = chosen;
  } else {
    const canvas = await captureA4InvoiceCanvas(invoice, settings, {
      ...options,
      scale: options.scale ?? 2.2,
    });
    let chosen = await canvasToBlob(canvas, mimeType);
    if (chosen.size > MAX_EXPORT_BYTES) {
      const midCanvas = await captureA4InvoiceCanvas(invoice, settings, {
        ...options,
        scale: 1.85,
      });
      chosen = await canvasToBlob(midCanvas, mimeType);
    }
    finalBlob = chosen;
  }

  if (imageCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = imageCache.keys().next().value;
    if (oldestKey) imageCache.delete(oldestKey);
  }
  imageCache.set(key, { blob: finalBlob, fileName, bytes: finalBlob.size });

  return {
    blob: finalBlob,
    fileName,
    bytes: finalBlob.size,
    fromCache: false,
  };
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportInvoiceAsImage(
  invoice: Invoice,
  settings: AppSettings,
  format: InvoiceImageFormat,
  options: InvoiceCaptureOptions = {}
): Promise<InvoiceImageResult> {
  const res = await generateInvoiceImageBlob(invoice, settings, format, options);
  triggerBlobDownload(res.blob, res.fileName);
  return { ...res, shared: false };
}

export async function shareInvoiceImage(
  invoice: Invoice,
  settings: AppSettings,
  format: InvoiceImageFormat = 'jpg',
  options: InvoiceCaptureOptions = {}
): Promise<InvoiceImageResult> {
  const res = await generateInvoiceImageBlob(invoice, settings, format, options);
  const mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const file = new File([res.blob], res.fileName, { type: mimeType });

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        title: `Invoice ${invoice.id}`,
        text: `Invoice ${invoice.id} for ${invoice.customerName}`,
        files: [file],
      });
      return { ...res, shared: true };
    } catch {
      // Fall back to direct download if share sheet is dismissed or unsupported in iframe
    }
  }

  triggerBlobDownload(res.blob, res.fileName);
  return { ...res, shared: false };
}

export function clearInvoiceImageCache() {
  imageCache.clear();
}
