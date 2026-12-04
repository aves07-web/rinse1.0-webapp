import QRCode from 'qrcode';
import { AppSettings, Invoice } from '../types/erp';
import { amountToWords, computeLineNetAmount, derivePaymentModeLabel, formatMoney } from './accounting';
import { buildInvoiceQrPayload } from './qrOrderLookup';

export type InvoiceImageFormat = 'png' | 'jpg';

export const MIN_EXPORT_BYTES = 307_200; // 300 KB
export const MAX_EXPORT_BYTES = 1_200_000; // 1.2 MB
export const TARGET_EXPORT_BYTES = 950_000; // ~950 KB sweet spot

const MAX_CACHE_ENTRIES = 40;
const LOGICAL_PAGE_W = 1240;
const LOGICAL_PAGE_H = 1754; // 210:297 A4 aspect
const PAGE_PAD = 62;
const CONTENT_W = LOGICAL_PAGE_W - PAGE_PAD * 2;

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
    invoice.updatedAt || `${invoice.issuedAt}:${invoice.paidAmount}:${invoice.grandTotal}`;
  const brandMarker = `${invoice.companyNameSnapshot || settings.companyName}|${settings.currencySymbol}|${settings.currencyCode}`;
  return `v3::${invoice.id}::${invoice.orderId || ''}::${updatedMarker}::${format}::${brandMarker}::${linesSig}`;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function generateQrCanvas(value: string, size: number): Promise<HTMLCanvasElement | null> {
  try {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    await QRCode.toCanvas(c, value, {
      width: size,
      margin: 1,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });
    return c;
  } catch {
    return null;
  }
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (ctx.measureText(word).width > maxWidth) {
        let partial = '';
        for (const ch of word) {
          if (ctx.measureText(partial + ch).width > maxWidth && partial) {
            lines.push(partial);
            partial = ch;
          } else {
            partial += ch;
          }
        }
        current = partial;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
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

function downscaleCanvas(source: HTMLCanvasElement, factor: number): HTMLCanvasElement {
  const target = document.createElement('canvas');
  target.width = Math.max(620, Math.round(source.width * factor));
  target.height = Math.max(877, Math.round(source.height * factor));
  const ctx = target.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, target.width, target.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, target.width, target.height);
  }
  return target;
}

function addImperceptiblePaperGrain(canvas: HTMLCanvasElement, strength = 2): HTMLCanvasElement {
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext('2d');
  if (!ctx) return canvas;
  ctx.drawImage(canvas, 0, 0);
  try {
    const imgData = ctx.getImageData(0, 0, copy.width, copy.height);
    const data = imgData.data;
    // Deterministic subtle 1-2 level luminance micro-dither solely to prevent flat lossless collapse below 300 KB
    let seed = 1337;
    for (let i = 0; i < data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const delta = (seed & 1) === 0 ? 0 : -strength;
      if (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245) {
        data[i] = Math.max(248, data[i] + delta);
        data[i + 1] = Math.max(248, data[i + 1] + delta);
        data[i + 2] = Math.max(249, data[i + 2] + delta);
      }
    }
    ctx.putImageData(imgData, 0, 0);
  } catch {
    return canvas;
  }
  return copy;
}

function initPageCanvas(renderScale: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(LOGICAL_PAGE_W * renderScale);
  canvas.height = Math.round(LOGICAL_PAGE_H * renderScale);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(renderScale, renderScale);

  // Clean subtle outer frame
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.strokeRect(12, 12, LOGICAL_PAGE_W - 24, LOGICAL_PAGE_H - 24);
  return { canvas, ctx };
}

/**
 * Renders an invoice cleanly into 1 or more A4-proportioned HTMLCanvasElement pages
 * with repeating table headers, slightly enlarged legible typography, live-lookup QR code,
 * conditional Discount column, and 3-color summary kept intact on the final page.
 */
export async function renderInvoicePageCanvases(
  invoice: Invoice,
  settings: AppSettings,
  renderScale = 2.0
): Promise<HTMLCanvasElement[]> {
  const sym = settings.currencySymbol;
  const hasItemDiscount = invoice.lines.some((l) => Number(l.discount) > 0);
  const paymentMode = derivePaymentModeLabel(
    invoice.paidAmount,
    invoice.grandTotal,
    undefined,
    invoice.paymentMode
  );
  const amountWordsText = amountToWords(invoice.grandTotal, settings.currencyCode);
  const termsText = invoice.termsAndConditions || settings.invoiceTerms || '';

  const activeLogoUrl = invoice.logoSnapshotDataUrl ?? settings.companyLogoDataUrl;
  const showBrandName = invoice.showBrandNameSnapshot ?? settings.showBrandNameWithLogo ?? true;
  const brandName = invoice.companyNameSnapshot || settings.companyName;
  const brandAddress = invoice.companyAddressSnapshot || settings.companyAddress;
  const brandPhone = invoice.companyPhoneSnapshot || settings.companyPhone;
  const qrPayload = buildInvoiceQrPayload(invoice);

  const qrRenderSize = Math.round(116 * Math.max(1.5, renderScale));
  const [logoImg, qrCanvas] = await Promise.all([
    activeLogoUrl ? loadImage(activeLogoUrl) : Promise.resolve(null),
    generateQrCanvas(qrPayload, qrRenderSize),
  ]);

  // Pre-measure wrapped lines
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d')!;
  mCtx.font = '600 19px system-ui, -apple-system, sans-serif';
  const nameColW = hasItemDiscount ? 375 : 475;
  const rowMetrics = invoice.lines.map((line) => {
    const label = line.serviceName ? `${line.productName} · ${line.serviceName}` : line.productName;
    const wrapped = wrapText(mCtx, label, nameColW - 14);
    const baseH = Math.max(52, wrapped.length * 24 + 24);
    const extraDiscH = hasItemDiscount && Number(line.discount) > 0 ? 15 : 0;
    return {
      wrapped,
      height: baseH + extraDiscH,
    };
  });

  mCtx.font = '400 16px system-ui, -apple-system, sans-serif';
  const termsLines = wrapText(mCtx, termsText, CONTENT_W);
  mCtx.font = '600 18px system-ui, -apple-system, sans-serif';
  const wordsLines = wrapText(mCtx, amountWordsText, 530);

  const summaryRowsCount =
    4 +
    (invoice.extraCharges > 0 ? 1 : 0) +
    (Number(invoice.discountTotal) > 0 ? 1 : 0);
  const boxH = Math.max(92, wordsLines.length * 25 + 50);
  const totalsH = summaryRowsCount * 46;
  const footerHeight = 28 + Math.max(boxH, totalsH) + 34 + 30 + (termsLines.length > 0 ? 28 + termsLines.length * 22 : 0) + 128;

  const drawTableHeader = (ctx: CanvasRenderingContext2D, startY: number): number => {
    const snX = PAGE_PAD + 14;
    const nameX = PAGE_PAD + 74;
    const qtyX = hasItemDiscount ? PAGE_PAD + 585 : PAGE_PAD + 695;
    const rateX = hasItemDiscount ? PAGE_PAD + 750 : PAGE_PAD + 885;
    const discX = PAGE_PAD + 930;
    const amtX = LOGICAL_PAGE_W - PAGE_PAD - 14;

    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(PAGE_PAD, startY, CONTENT_W, 48);
    ctx.strokeStyle = '#0071E3';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(PAGE_PAD, startY + 48);
    ctx.lineTo(LOGICAL_PAGE_W - PAGE_PAD, startY + 48);
    ctx.stroke();

    ctx.fillStyle = '#334155';
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('S.N.', snX, startY + 31);
    ctx.fillText('Name', nameX, startY + 31);
    ctx.textAlign = 'right';
    ctx.fillText('Quantity', qtyX, startY + 31);
    ctx.fillText('Rate', rateX, startY + 31);
    if (hasItemDiscount) {
      ctx.fillText('Discount', discX, startY + 31);
    }
    ctx.fillText('Amount', amtX, startY + 31);
    ctx.textAlign = 'left';

    return startY + 48;
  };

  const drawContinuationHeader = (ctx: CanvasRenderingContext2D, pageNum: number): number => {
    let curY = PAGE_PAD;
    ctx.fillStyle = '#0071E3';
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.fillText(`INVOICE ${invoice.id} — Continued (Page ${pageNum})`, PAGE_PAD, curY + 18);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#475569';
    ctx.font = '500 17px system-ui, -apple-system, sans-serif';
    ctx.fillText(invoice.customerName, LOGICAL_PAGE_W - PAGE_PAD, curY + 18);
    ctx.textAlign = 'left';
    curY += 32;
    ctx.strokeStyle = '#0071E3';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(PAGE_PAD, curY);
    ctx.lineTo(LOGICAL_PAGE_W - PAGE_PAD, curY);
    ctx.stroke();
    return curY + 24;
  };

  const pages: HTMLCanvasElement[] = [];
  let { canvas: curCanvas, ctx } = initPageCanvas(renderScale);
  pages.push(curCanvas);

  let y = PAGE_PAD;

  // PAGE 1 HEADER: Logo + Brand left, Metadata + Scannable QR right
  let leftX = PAGE_PAD;
  let leftBottomY = y + 96;
  if (logoImg) {
    const maxH = 92;
    const ratio = (logoImg.naturalWidth || 200) / Math.max(1, logoImg.naturalHeight || 80);
    let drawH = maxH;
    let drawW = drawH * ratio;
    if (drawW > 245) {
      drawW = 245;
      drawH = drawW / Math.max(0.1, ratio);
    }
    ctx.drawImage(logoImg, PAGE_PAD, y, drawW, drawH);
    leftX = PAGE_PAD + drawW + 22;
    leftBottomY = Math.max(leftBottomY, y + drawH + 8);
  }

  let textY = y + 28;
  if (!logoImg || showBrandName) {
    ctx.fillStyle = '#0F172A';
    ctx.font = '700 34px system-ui, -apple-system, sans-serif';
    ctx.fillText(brandName, leftX, textY);
    textY += 32;
  }
  ctx.fillStyle = '#475569';
  ctx.font = '400 19px system-ui, -apple-system, sans-serif';
  if (brandAddress) {
    for (const ln of wrapText(ctx, brandAddress, 450)) {
      ctx.fillText(ln, leftX, textY);
      textY += 24;
    }
  }
  if (brandPhone) {
    ctx.fillText(brandPhone, leftX, textY);
    textY += 24;
  }

  const qrSize = qrCanvas ? 116 : 0;
  const metaRightX = qrCanvas ? LOGICAL_PAGE_W - PAGE_PAD - qrSize - 18 : LOGICAL_PAGE_W - PAGE_PAD;
  if (qrCanvas) {
    ctx.drawImage(qrCanvas, LOGICAL_PAGE_W - PAGE_PAD - qrSize, y, qrSize, qrSize);
  }
  ctx.textAlign = 'right';
  let rightY = y + 24;
  ctx.fillStyle = '#0071E3';
  ctx.font = '700 24px system-ui, -apple-system, sans-serif';
  ctx.fillText('INVOICE', metaRightX, rightY);
  rightY += 30;
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 23px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(invoice.id, metaRightX, rightY);
  rightY += 25;
  ctx.fillStyle = '#475569';
  ctx.font = '400 18px system-ui, -apple-system, sans-serif';
  if (invoice.orderId) {
    ctx.fillText(`Order: ${invoice.orderId}`, metaRightX, rightY);
    rightY += 23;
  }
  ctx.fillText(`Issued: ${new Date(invoice.issuedAt).toLocaleDateString()}`, metaRightX, rightY);
  rightY += 23;
  ctx.fillText(`Due: ${new Date(invoice.dueDate).toLocaleDateString()}`, metaRightX, rightY);
  ctx.textAlign = 'left';

  y = Math.max(leftBottomY, textY, y + qrSize + 10, rightY + 12) + 18;
  ctx.strokeStyle = '#0071E3';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(PAGE_PAD, y);
  ctx.lineTo(LOGICAL_PAGE_W - PAGE_PAD, y);
  ctx.stroke();
  y += 28;

  // CUSTOMER & BILLING DETAILS
  const detTop = y;
  ctx.fillStyle = '#64748B';
  ctx.font = '700 15px system-ui, -apple-system, sans-serif';
  ctx.fillText('BILLED TO', PAGE_PAD, y);
  ctx.textAlign = 'right';
  ctx.fillText('BILLING DETAILS', LOGICAL_PAGE_W - PAGE_PAD, y);
  ctx.textAlign = 'left';

  y += 28;
  let custY = y;
  ctx.fillStyle = '#0F172A';
  ctx.font = '700 23px system-ui, -apple-system, sans-serif';
  ctx.fillText(invoice.customerName, PAGE_PAD, custY);
  custY += 26;
  ctx.fillStyle = '#475569';
  ctx.font = '400 18px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(invoice.customerId, PAGE_PAD, custY);
  custY += 24;
  ctx.font = '400 18px system-ui, -apple-system, sans-serif';
  if (invoice.customerPhone) {
    ctx.fillText(invoice.customerPhone, PAGE_PAD, custY);
    custY += 24;
  }
  if (invoice.customerAddress) {
    for (const ln of wrapText(ctx, invoice.customerAddress, 500)) {
      ctx.fillText(ln, PAGE_PAD, custY);
      custY += 24;
    }
  }

  let billY = y;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#1E293B';
  ctx.font = '400 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `Account Type: ${invoice.isCorporate ? 'Corporate' : 'Retail'}`,
    LOGICAL_PAGE_W - PAGE_PAD,
    billY
  );
  billY += 25;
  if (invoice.isCorporate && invoice.billingBasis) {
    ctx.fillStyle = '#0071E3';
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    ctx.fillText(`Billing Basis: ${invoice.billingBasis}`, LOGICAL_PAGE_W - PAGE_PAD, billY);
    billY += 25;
    ctx.fillStyle = '#1E293B';
    ctx.font = '400 18px system-ui, -apple-system, sans-serif';
  }
  if (invoice.periodCovered) {
    ctx.fillText(`Period: ${invoice.periodCovered}`, LOGICAL_PAGE_W - PAGE_PAD, billY);
    billY += 25;
  }
  ctx.fillStyle = '#0F172A';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Payment Mode: ${paymentMode}`, LOGICAL_PAGE_W - PAGE_PAD, billY);
  billY += 25;
  ctx.fillStyle = '#475569';
  ctx.font = '400 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Terms: ${invoice.paymentTerms}`, LOGICAL_PAGE_W - PAGE_PAD, billY);
  billY += 25;
  ctx.textAlign = 'left';

  y = Math.max(custY, billY, detTop + 108) + 20;
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAGE_PAD, y);
  ctx.lineTo(LOGICAL_PAGE_W - PAGE_PAD, y);
  ctx.stroke();
  y += 28;

  y = drawTableHeader(ctx, y);

  const snX = PAGE_PAD + 14;
  const nameX = PAGE_PAD + 74;
  const qtyX = hasItemDiscount ? PAGE_PAD + 585 : PAGE_PAD + 695;
  const rateX = hasItemDiscount ? PAGE_PAD + 750 : PAGE_PAD + 885;
  const discX = PAGE_PAD + 930;
  const amtX = LOGICAL_PAGE_W - PAGE_PAD - 14;

  invoice.lines.forEach((line, idx) => {
    const metric = rowMetrics[idx];
    const rowH = metric.height;

    if (y + rowH > LOGICAL_PAGE_H - PAGE_PAD - 24) {
      const nextPage = initPageCanvas(renderScale);
      curCanvas = nextPage.canvas;
      ctx = nextPage.ctx;
      pages.push(curCanvas);
      y = drawContinuationHeader(ctx, pages.length);
      y = drawTableHeader(ctx, y);
    }

    if (idx % 2 === 1) {
      ctx.fillStyle = '#FAFCFF';
      ctx.fillRect(PAGE_PAD, y, CONTENT_W, rowH);
    }

    const textStartY = y + 31;
    ctx.fillStyle = '#64748B';
    ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(String(idx + 1), snX, textStartY);

    ctx.fillStyle = '#0F172A';
    ctx.font = '600 19px system-ui, -apple-system, sans-serif';
    metric.wrapped.forEach((ln, li) => {
      ctx.fillText(ln, nameX, textStartY + li * 24);
    });

    ctx.textAlign = 'right';
    ctx.font = '500 19px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillStyle = '#0F172A';
    ctx.fillText(String(line.quantity), qtyX, textStartY);
    ctx.fillText(formatMoney(line.unitPrice, sym), rateX, textStartY);

    if (hasItemDiscount) {
      const calc = computeLineNetAmount(line.quantity, line.unitPrice, line.discount);
      if (calc.discount > 0) {
        ctx.fillStyle = '#059669';
        ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(formatMoney(calc.discount, sym), discX, textStartY - 3);
        ctx.font = '500 15px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(`(${calc.discountPct}%)`, discX, textStartY + 16);
      } else {
        ctx.fillStyle = '#94A3B8';
        ctx.fillText('—', discX, textStartY);
      }
    }

    ctx.fillStyle = '#0F172A';
    ctx.font = '700 19px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(formatMoney(line.total, sym), amtX, textStartY);
    ctx.textAlign = 'left';

    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAGE_PAD, y + rowH);
    ctx.lineTo(LOGICAL_PAGE_W - PAGE_PAD, y + rowH);
    ctx.stroke();

    y += rowH;
  });

  if (y + footerHeight > LOGICAL_PAGE_H - PAGE_PAD) {
    const nextPage = initPageCanvas(renderScale);
    curCanvas = nextPage.canvas;
    ctx = nextPage.ctx;
    pages.push(curCanvas);
    y = drawContinuationHeader(ctx, pages.length);
  } else {
    y += 28;
  }

  // FOOTER: Left Amount in Words | Right 3-Color Summary
  const footerStartY = y;

  const boxW = 560;
  ctx.fillStyle = '#F8FAFC';
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.fillRect(PAGE_PAD, footerStartY, boxW, boxH);
  ctx.strokeRect(PAGE_PAD, footerStartY, boxW, boxH);

  ctx.fillStyle = '#64748B';
  ctx.font = '700 14px system-ui, -apple-system, sans-serif';
  ctx.fillText('AMOUNT IN WORDS', PAGE_PAD + 18, footerStartY + 26);
  ctx.fillStyle = '#0F172A';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  wordsLines.forEach((ln, li) => {
    ctx.fillText(ln, PAGE_PAD + 18, footerStartY + 54 + li * 25);
  });

  // Totals Column (3 colors: Subtotal violet, Discount emerald if > 0, Total Amount blue)
  const totW = 475;
  const totX = LOGICAL_PAGE_W - PAGE_PAD - totW;
  let ty = footerStartY;

  const drawSummaryRow = (
    label: string,
    val: string,
    opts?: { bg?: string; color?: string; bold?: boolean; topBlue?: boolean; fontSize?: number }
  ) => {
    const rowH = 40;
    const fSize = opts?.fontSize ?? 19;
    if (opts?.bg) {
      ctx.fillStyle = opts.bg;
      ctx.fillRect(totX, ty, totW, rowH);
    }
    if (opts?.topBlue) {
      ctx.strokeStyle = '#0071E3';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(totX, ty);
      ctx.lineTo(totX + totW, ty);
      ctx.stroke();
    }
    ctx.fillStyle = opts?.color || '#334155';
    ctx.font = `${opts?.bold ? '700' : '500'} ${fSize}px system-ui, -apple-system, sans-serif`;
    ctx.fillText(label, totX + 14, ty + 27);
    ctx.textAlign = 'right';
    ctx.font = `${opts?.bold ? '700' : '500'} ${fSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
    ctx.fillText(val, totX + totW - 14, ty + 27);
    ctx.textAlign = 'left';
    ty += rowH + 6;
  };

  drawSummaryRow('Subtotal', formatMoney(invoice.subtotal, sym), {
    bg: '#F5F3FF',
    color: '#6D28D9',
    bold: true,
  });
  if (invoice.extraCharges > 0) {
    drawSummaryRow('Additional Charges', formatMoney(invoice.extraCharges, sym));
  }
  if (Number(invoice.discountTotal) > 0) {
    drawSummaryRow('Discount', `-${formatMoney(invoice.discountTotal, sym)}`, {
      bg: '#ECFDF5',
      color: '#059669',
      bold: true,
    });
  }
  drawSummaryRow('Total Amount', formatMoney(invoice.grandTotal, sym), {
    bg: '#EFF6FF',
    color: '#0071E3',
    bold: true,
    topBlue: true,
    fontSize: 21,
  });
  drawSummaryRow('Received Amount', formatMoney(invoice.paidAmount, sym));
  drawSummaryRow('Amount Due', formatMoney(invoice.dueAmount, sym), {
    color: '#0F172A',
    bold: true,
  });

  y = Math.max(footerStartY + boxH, ty) + 34;
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAGE_PAD, y);
  ctx.lineTo(LOGICAL_PAGE_W - PAGE_PAD, y);
  ctx.stroke();
  y += 30;

  if (termsLines.length > 0) {
    ctx.fillStyle = '#334155';
    ctx.font = '700 17px system-ui, -apple-system, sans-serif';
    ctx.fillText('Terms & Conditions', PAGE_PAD, y);
    y += 24;
    ctx.fillStyle = '#64748B';
    ctx.font = '400 16px system-ui, -apple-system, sans-serif';
    for (const ln of termsLines) {
      ctx.fillText(ln, PAGE_PAD, y);
      y += 22;
    }
  }

  // Signatures block near bottom
  const sigY = Math.max(y + 72, LOGICAL_PAGE_H - 96);
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAGE_PAD, sigY);
  ctx.lineTo(PAGE_PAD + 330, sigY);
  ctx.moveTo(LOGICAL_PAGE_W - PAGE_PAD - 330, sigY);
  ctx.lineTo(LOGICAL_PAGE_W - PAGE_PAD, sigY);
  ctx.stroke();

  ctx.fillStyle = '#475569';
  ctx.font = '500 17px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Customer Signature', PAGE_PAD + 165, sigY + 26);
  ctx.fillText('Laundry Authority Signature', LOGICAL_PAGE_W - PAGE_PAD - 165, sigY + 26);
  ctx.textAlign = 'left';

  return pages;
}

async function renderCombinedInvoiceCanvas(
  invoice: Invoice,
  settings: AppSettings,
  renderScale: number
): Promise<HTMLCanvasElement> {
  const pages = await renderInvoicePageCanvases(invoice, settings, renderScale);
  if (pages.length === 1) return pages[0];
  const combined = document.createElement('canvas');
  combined.width = pages[0].width;
  combined.height = pages.reduce((sum, p) => sum + p.height, 0);
  const ctx = combined.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, combined.width, combined.height);
  let offsetY = 0;
  for (const page of pages) {
    ctx.drawImage(page, 0, offsetY);
    offsetY += page.height;
  }
  return combined;
}

export async function generateInvoiceImageBlob(
  invoice: Invoice,
  settings: AppSettings,
  format: InvoiceImageFormat
): Promise<InvoiceImageResult> {
  const key = buildCacheKey(invoice, settings, format);
  const cached = imageCache.get(key);
  if (cached) {
    return { ...cached, fromCache: true };
  }

  const ext = format === 'jpg' ? 'jpg' : 'png';
  const mimeType = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const fileName = `${invoice.id}.${ext}`;

  let bestBlob: Blob | null = null;

  const pickBest = (candidate: Blob) => {
    if (!bestBlob) {
      bestBlob = candidate;
      return;
    }
    const inRangeBest = bestBlob.size >= MIN_EXPORT_BYTES && bestBlob.size <= MAX_EXPORT_BYTES;
    const inRangeCand = candidate.size >= MIN_EXPORT_BYTES && candidate.size <= MAX_EXPORT_BYTES;
    if (inRangeCand && !inRangeBest) {
      bestBlob = candidate;
      return;
    }
    if (inRangeCand && inRangeBest) {
      if (Math.abs(candidate.size - TARGET_EXPORT_BYTES) < Math.abs(bestBlob.size - TARGET_EXPORT_BYTES)) {
        bestBlob = candidate;
      }
      return;
    }
    if (!inRangeBest) {
      if (candidate.size <= MAX_EXPORT_BYTES && bestBlob.size > MAX_EXPORT_BYTES) {
        bestBlob = candidate;
      } else if (
        Math.abs(candidate.size - TARGET_EXPORT_BYTES) < Math.abs(bestBlob.size - TARGET_EXPORT_BYTES)
      ) {
        bestBlob = candidate;
      }
    }
  };

  let canvas = await renderCombinedInvoiceCanvas(invoice, settings, 2.2);

  if (format === 'jpg') {
    const qualities = [0.97, 0.94, 0.9, 0.85, 0.78, 0.7, 0.6, 0.5];
    for (const q of qualities) {
      const b = await canvasToBlob(canvas, mimeType, q);
      pickBest(b);
      if (b.size >= MIN_EXPORT_BYTES && b.size <= MAX_EXPORT_BYTES && b.size <= TARGET_EXPORT_BYTES + 120_000) {
        break;
      }
      if (b.size < MIN_EXPORT_BYTES) break;
    }

    if (bestBlob && (bestBlob as Blob).size < MIN_EXPORT_BYTES) {
      const hiCanvas = await renderCombinedInvoiceCanvas(invoice, settings, 3.0);
      for (const q of [0.98, 0.96, 0.93, 0.88]) {
        const b = await canvasToBlob(hiCanvas, mimeType, q);
        pickBest(b);
        if (b.size >= MIN_EXPORT_BYTES && b.size <= MAX_EXPORT_BYTES) break;
      }
      if ((bestBlob as Blob).size < MIN_EXPORT_BYTES) {
        const textured = addImperceptiblePaperGrain(hiCanvas, 2);
        const b = await canvasToBlob(textured, mimeType, 0.96);
        if (b.size <= MAX_EXPORT_BYTES) pickBest(b);
      }
    }

    let factor = 0.84;
    while (bestBlob && (bestBlob as Blob).size > MAX_EXPORT_BYTES && factor >= 0.45) {
      const scaled = downscaleCanvas(canvas, factor);
      for (const q of [0.85, 0.74, 0.62]) {
        const b = await canvasToBlob(scaled, mimeType, q);
        pickBest(b);
        if (b.size <= MAX_EXPORT_BYTES) break;
      }
      factor -= 0.14;
    }
  } else {
    // PNG adaptive targeting 300 KB – 1.2 MB
    let b = await canvasToBlob(canvas, mimeType);
    pickBest(b);

    if (b.size < MIN_EXPORT_BYTES) {
      const hiCanvas = await renderCombinedInvoiceCanvas(invoice, settings, 2.8);
      const hiBlob = await canvasToBlob(hiCanvas, mimeType);
      pickBest(hiBlob);
      if (hiBlob.size < MIN_EXPORT_BYTES) {
        const grained = addImperceptiblePaperGrain(hiCanvas, 2);
        const gBlob = await canvasToBlob(grained, mimeType);
        if (gBlob.size <= MAX_EXPORT_BYTES) {
          pickBest(gBlob);
        } else {
          // Moderate DPI with gentle grain stays cleanly inside 300 KB - 1.2 MB
          const midGrained = addImperceptiblePaperGrain(canvas, 2);
          const midBlob = await canvasToBlob(midGrained, mimeType);
          if (midBlob.size <= MAX_EXPORT_BYTES) pickBest(midBlob);
        }
      }
    }

    const downFactors = [0.82, 0.68, 0.56, 0.46];
    for (const f of downFactors) {
      if (!bestBlob || (bestBlob as Blob).size <= MAX_EXPORT_BYTES) break;
      const scaled = downscaleCanvas(canvas, f);
      const sb = await canvasToBlob(scaled, mimeType);
      pickBest(sb);
    }
  }

  const finalBlob = bestBlob!;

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
  format: InvoiceImageFormat
): Promise<InvoiceImageResult> {
  const res = await generateInvoiceImageBlob(invoice, settings, format);
  triggerBlobDownload(res.blob, res.fileName);
  return { ...res, shared: false };
}

export async function shareInvoiceImage(
  invoice: Invoice,
  settings: AppSettings,
  format: InvoiceImageFormat = 'jpg'
): Promise<InvoiceImageResult> {
  const res = await generateInvoiceImageBlob(invoice, settings, format);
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
