import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { AppSettings, Invoice, LogoSizePreset } from '../types/erp';
import { amountToWords, computeLineNetAmount, derivePaymentModeLabel, formatMoney } from '../utils/accounting';
import { buildInvoiceQrPayload } from '../utils/qrOrderLookup';
import { QrCanvas } from './QrCanvas';

export const A4_WIDTH_PX = 794;
export const A4_MIN_HEIGHT_PX = 1123;

function getA4LogoMaxHeightPx(size?: LogoSizePreset): number {
  if (size === 'Small') return 52;
  if (size === 'Large') return 80;
  return 64;
}

export interface A4InvoiceDocumentProps {
  invoice: Invoice;
  settings: AppSettings;
  isPreviewFrame?: boolean;
}

export const A4InvoiceDocument = forwardRef<HTMLDivElement, A4InvoiceDocumentProps>(
  function A4InvoiceDocument({ invoice, settings }, ref) {
    const sym = settings.currencySymbol;
    const logoUrl = invoice.logoSnapshotDataUrl || settings.companyLogoDataUrl;
    const logoSize = invoice.logoSizeSnapshot ?? settings.companyLogoSize ?? 'Medium';
    const showBrandName = invoice.showBrandNameSnapshot ?? settings.showBrandNameWithLogo ?? true;
    const brandName = invoice.companyNameSnapshot || settings.companyName;
    const brandAddress = invoice.companyAddressSnapshot || settings.companyAddress;
    const brandPhone = invoice.companyPhoneSnapshot || settings.companyPhone;
    const logoMaxPx = getA4LogoMaxHeightPx(logoSize);
    const hasPerItemDiscount = invoice.lines.some((l) => Number(l.discount) > 0);
    const paymentMode = derivePaymentModeLabel(
      invoice.paidAmount,
      invoice.grandTotal,
      undefined,
      invoice.paymentMode
    );
    const amountWords = amountToWords(invoice.grandTotal, settings.currencyCode);
    const qrPayload = buildInvoiceQrPayload(invoice);
    const termsText = invoice.termsAndConditions || settings.invoiceTerms || '';

    return (
      <div
        ref={ref}
        data-a4-invoice-id={invoice.id}
        className="print-only-container a4-invoice-sheet"
        style={{
          width: `${A4_WIDTH_PX}px`,
          minWidth: `${A4_WIDTH_PX}px`,
          maxWidth: `${A4_WIDTH_PX}px`,
          minHeight: `${A4_MIN_HEIGHT_PX}px`,
          padding: '40px 44px',
          boxSizing: 'border-box',
          backgroundColor: '#FFFFFF',
          color: '#0F172A',
          fontFamily: "'DM Sans', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          margin: '0 auto',
          border: 'none',
          boxShadow: 'none',
          transform: 'none',
        }}
      >
        {/* Top Flow: Header + Customer/Billing Details + Items Table + Totals */}
        <div>
          {invoice.status === 'Voided' && (
            <div
              style={{
                marginBottom: '14px',
                padding: '8px 14px',
                borderRadius: '8px',
                border: '1.5px solid #DC2626',
                backgroundColor: '#FEF2F2',
                color: '#991B1B',
                fontSize: '12px',
                fontWeight: 700,
                letterSpacing: '0.04em',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <span>VOIDED INVOICE — ORDER CANCELLED</span>
              <span style={{ fontWeight: 500, fontSize: '11px' }}>
                {invoice.voidReason || (invoice.voidedAt ? `Voided ${new Date(invoice.voidedAt).toLocaleDateString()}` : '')}
              </span>
            </div>
          )}
          {/* Header */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'row',
              flexWrap: 'nowrap',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: '24px',
              paddingBottom: '18px',
              borderBottom: '2px solid #0071E3',
            }}
          >
            <div
              style={{
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                gap: '16px',
                minWidth: 0,
                maxWidth: '58%',
              }}
            >
              {logoUrl && (
                <img
                  src={logoUrl}
                  alt={`${brandName} logo`}
                  style={{
                    height: `${logoMaxPx}px`,
                    width: 'auto',
                    maxWidth: '180px',
                    objectFit: 'contain',
                    flexShrink: 0,
                    display: 'block',
                  }}
                />
              )}
              <div style={{ minWidth: 0 }}>
                {(!logoUrl || showBrandName) && (
                  <h2
                    style={{
                      margin: 0,
                      fontSize: '23px',
                      fontWeight: 700,
                      letterSpacing: '-0.02em',
                      color: '#0F172A',
                      lineHeight: 1.18,
                    }}
                  >
                    {brandName}
                  </h2>
                )}
                {brandAddress && (
                  <p
                    style={{
                      margin: '4px 0 0 0',
                      fontSize: '12.5px',
                      color: '#475569',
                      lineHeight: 1.38,
                    }}
                  >
                    {brandAddress}
                  </p>
                )}
                {brandPhone && (
                  <p
                    style={{
                      margin: '2px 0 0 0',
                      fontSize: '12.5px',
                      color: '#475569',
                      lineHeight: 1.38,
                    }}
                  >
                    {brandPhone}
                  </p>
                )}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: '14px',
                flexShrink: 0,
              }}
            >
              <div
                style={{
                  textAlign: 'right',
                  fontSize: '12.5px',
                  lineHeight: 1.45,
                }}
              >
                <p
                  style={{
                    margin: 0,
                    fontSize: '16px',
                    fontWeight: 700,
                    letterSpacing: '0.06em',
                    color: '#0071E3',
                    textTransform: 'uppercase',
                  }}
                >
                  INVOICE
                </p>
                <p
                  style={{
                    margin: '2px 0 0 0',
                    fontSize: '15px',
                    fontWeight: 700,
                    color: '#0F172A',
                    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                  }}
                >
                  {invoice.id}
                </p>
                {invoice.orderId && (
                  <p
                    style={{
                      margin: '2px 0 0 0',
                      fontSize: '11.5px',
                      color: '#475569',
                      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                    }}
                  >
                    Order: {invoice.orderId}
                  </p>
                )}
                <p style={{ margin: '2px 0 0 0', color: '#475569' }}>
                  Issued: {new Date(invoice.issuedAt).toLocaleDateString()}
                </p>
                <p style={{ margin: '1px 0 0 0', color: '#475569' }}>
                  Due: {new Date(invoice.dueDate).toLocaleDateString()}
                </p>
              </div>
              <QrCanvas value={qrPayload} size={76} />
            </div>
          </div>

          {/* Customer & Billing Details */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '24px',
              padding: '16px 0',
              borderBottom: '1px solid #E2E8F0',
              fontSize: '12.5px',
              lineHeight: 1.45,
            }}
          >
            <div>
              <p
                style={{
                  margin: 0,
                  fontSize: '10.5px',
                  fontWeight: 700,
                  color: '#64748B',
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                }}
              >
                Billed To
              </p>
              <p
                style={{
                  margin: '4px 0 0 0',
                  fontSize: '15px',
                  fontWeight: 600,
                  color: '#0F172A',
                }}
              >
                {invoice.customerName}
              </p>
              <p
                style={{
                  margin: '2px 0 0 0',
                  fontSize: '11.5px',
                  color: '#475569',
                  fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                }}
              >
                {invoice.customerId}
              </p>
              {invoice.customerPhone && (
                <p style={{ margin: '2px 0 0 0', color: '#475569' }}>{invoice.customerPhone}</p>
              )}
              {invoice.customerAddress && (
                <p style={{ margin: '2px 0 0 0', color: '#475569' }}>{invoice.customerAddress}</p>
              )}
            </div>

            <div style={{ textAlign: 'right' }}>
              <p
                style={{
                  margin: 0,
                  fontSize: '10.5px',
                  fontWeight: 700,
                  color: '#64748B',
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                }}
              >
                Billing Details
              </p>
              <p style={{ margin: '4px 0 0 0', color: '#1E293B' }}>
                Account Type:{' '}
                <strong style={{ color: '#0F172A', fontWeight: 700 }}>
                  {invoice.isCorporate ? 'Corporate' : 'Retail'}
                </strong>
              </p>
              {invoice.isCorporate && invoice.billingBasis && (
                <p style={{ margin: '3px 0 0 0', color: '#0071E3', fontWeight: 600 }}>
                  Billing Basis: {invoice.billingBasis}
                </p>
              )}
              {invoice.periodCovered && (
                <p style={{ margin: '3px 0 0 0', color: '#334155' }}>
                  Period: {invoice.periodCovered}
                </p>
              )}
              <p style={{ margin: '3px 0 0 0', color: '#1E293B' }}>
                Payment Mode:{' '}
                <strong style={{ color: '#0F172A', fontWeight: 700 }}>{paymentMode}</strong>
              </p>
              <p style={{ margin: '3px 0 0 0', color: '#475569' }}>Terms: {invoice.paymentTerms}</p>
            </div>
          </div>

          {/* Items Table */}
          <table
            className="a4-invoice-table"
            style={{
              width: '100%',
              textAlign: 'left',
              fontSize: '12.5px',
              borderCollapse: 'collapse',
              margin: '18px 0',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <thead>
              <tr
                style={{
                  borderBottom: '2px solid #0071E3',
                  backgroundColor: '#F8FAFC',
                  color: '#334155',
                  fontWeight: 600,
                }}
              >
                <th style={{ padding: '10px 8px', width: '44px', fontWeight: 600 }}>S.N.</th>
                <th style={{ padding: '10px 8px', fontWeight: 600 }}>Name</th>
                <th style={{ padding: '10px 8px', textAlign: 'right', width: '76px', fontWeight: 600 }}>
                  Quantity
                </th>
                <th style={{ padding: '10px 8px', textAlign: 'right', width: '104px', fontWeight: 600 }}>
                  Rate
                </th>
                {hasPerItemDiscount && (
                  <th style={{ padding: '10px 8px', textAlign: 'right', width: '96px', fontWeight: 600 }}>
                    Discount
                  </th>
                )}
                <th style={{ padding: '10px 8px', textAlign: 'right', width: '112px', fontWeight: 600 }}>
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {invoice.lines.map((line, i) => {
                const calc = computeLineNetAmount(line.quantity, line.unitPrice, line.discount);
                return (
                  <tr
                    key={i}
                    style={{
                      borderBottom: '1px solid #E2E8F0',
                      backgroundColor: i % 2 === 1 ? '#FAFCFF' : '#FFFFFF',
                    }}
                  >
                    <td
                      style={{
                        padding: '11px 8px',
                        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                        color: '#64748B',
                        verticalAlign: 'top',
                      }}
                    >
                      {i + 1}
                    </td>
                    <td style={{ padding: '11px 8px', verticalAlign: 'top' }}>
                      <div
                        style={{
                          fontWeight: 600,
                          color: '#0F172A',
                          fontSize: '13.5px',
                          lineHeight: 1.35,
                        }}
                      >
                        {line.productName}
                      </div>
                      {line.serviceName && (
                        <div
                          style={{
                            fontSize: '12px',
                            color: '#64748B',
                            marginTop: '2px',
                            lineHeight: 1.3,
                          }}
                        >
                          {line.serviceName}
                        </div>
                      )}
                    </td>
                    <td
                      style={{
                        padding: '11px 8px',
                        textAlign: 'right',
                        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                        color: '#0F172A',
                        verticalAlign: 'top',
                      }}
                    >
                      {line.quantity}
                    </td>
                    <td
                      style={{
                        padding: '11px 8px',
                        textAlign: 'right',
                        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                        color: '#0F172A',
                        verticalAlign: 'top',
                      }}
                    >
                      {formatMoney(line.unitPrice, sym)}
                    </td>
                    {hasPerItemDiscount && (
                      <td
                        style={{
                          padding: '11px 8px',
                          textAlign: 'right',
                          fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                          verticalAlign: 'top',
                        }}
                      >
                        {calc.discount > 0 ? (
                          <div>
                            <span style={{ color: '#047857', fontWeight: 600 }}>
                              {formatMoney(calc.discount, sym)}
                            </span>
                            <span
                              style={{
                                display: 'block',
                                fontSize: '11px',
                                color: '#64748B',
                              }}
                            >
                              ({calc.discountPct}%)
                            </span>
                          </div>
                        ) : (
                          <span style={{ color: '#94A3B8' }}>—</span>
                        )}
                      </td>
                    )}
                    <td
                      style={{
                        padding: '11px 8px',
                        textAlign: 'right',
                        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                        fontWeight: 700,
                        color: '#0F172A',
                        verticalAlign: 'top',
                      }}
                    >
                      {formatMoney(line.total, sym)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {/* Amount in Words + Totals Summary */}
          <div
            className="a4-signature-keep"
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '20px',
              alignItems: 'start',
              borderTop: '1px solid #E2E8F0',
              paddingTop: '16px',
            }}
          >
            <div
              style={{
                padding: '14px',
                borderRadius: '8px',
                backgroundColor: '#F8FAFC',
                border: '1px solid #E2E8F0',
                fontSize: '12.5px',
              }}
            >
              <p
                style={{
                  margin: 0,
                  fontSize: '10.5px',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: '#64748B',
                }}
              >
                Amount in Words
              </p>
              <p
                style={{
                  margin: '5px 0 0 0',
                  color: '#0F172A',
                  fontWeight: 500,
                  lineHeight: 1.5,
                }}
              >
                {amountWords}
              </p>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <div
                style={{
                  width: '304px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '6px',
                  fontSize: '13px',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '7px 12px',
                    borderRadius: '8px',
                    backgroundColor: '#F5F3FF',
                    color: '#6D28D9',
                    fontWeight: 600,
                  }}
                >
                  <span>Subtotal</span>
                  <span
                    style={{
                      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                    }}
                  >
                    {formatMoney(invoice.subtotal, sym)}
                  </span>
                </div>

                {invoice.extraCharges > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '3px 12px',
                      color: '#475569',
                    }}
                  >
                    <span>Additional Charges</span>
                    <span
                      style={{
                        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                      }}
                    >
                      {formatMoney(invoice.extraCharges, sym)}
                    </span>
                  </div>
                )}

                {Number(invoice.discountTotal) > 0 && (
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '7px 12px',
                      borderRadius: '8px',
                      backgroundColor: '#ECFDF5',
                      color: '#047857',
                      fontWeight: 600,
                    }}
                  >
                    <span>Discount</span>
                    <span
                      style={{
                        fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                      }}
                    >
                      -{formatMoney(invoice.discountTotal, sym)}
                    </span>
                  </div>
                )}

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: '15px',
                    fontWeight: 700,
                    padding: '8px 12px',
                    borderRadius: '8px',
                    backgroundColor: '#EFF6FF',
                    color: '#0071E3',
                    border: '1px solid #BFDBFE',
                    borderTop: '2px solid #0071E3',
                  }}
                >
                  <span>Total Amount</span>
                  <span
                    style={{
                      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                    }}
                  >
                    {formatMoney(invoice.grandTotal, sym)}
                  </span>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '3px 12px',
                    color: '#334155',
                  }}
                >
                  <span>Received Amount</span>
                  <span
                    style={{
                      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                    }}
                  >
                    {formatMoney(invoice.paidAmount, sym)}
                  </span>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '2px 12px',
                    fontWeight: 700,
                    color: '#0F172A',
                  }}
                >
                  <span>Amount Due</span>
                  <span
                    style={{
                      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
                    }}
                  >
                    {formatMoney(invoice.dueAmount, sym)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Anchored Section: Terms & Conditions + Signatures */}
        <div
          className="a4-signature-keep"
          style={{
            marginTop: '28px',
            paddingTop: '16px',
            borderTop: '1px solid #E2E8F0',
            fontSize: '12px',
            color: '#64748B',
          }}
        >
          {termsText && (
            <div>
              <p style={{ margin: '0 0 4px 0', fontWeight: 600, color: '#334155' }}>
                Terms &amp; Conditions
              </p>
              <p style={{ margin: 0, lineHeight: 1.55 }}>{termsText}</p>
            </div>
          )}

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '48px',
              marginTop: '46px',
              paddingTop: '8px',
            }}
          >
            <div
              style={{
                borderTop: '1px solid #94A3B8',
                paddingTop: '8px',
                textAlign: 'center',
                color: '#334155',
                fontWeight: 500,
              }}
            >
              Customer Signature
            </div>
            <div
              style={{
                borderTop: '1px solid #94A3B8',
                paddingTop: '8px',
                textAlign: 'center',
                color: '#334155',
                fontWeight: 500,
              }}
            >
              Laundry Authority Signature
            </div>
          </div>
        </div>
      </div>
    );
  }
);

export interface ScaledA4InvoicePreviewProps {
  invoice: Invoice;
  settings: AppSettings;
  isPreviewFrame?: boolean;
}

/**
 * Scales the exact locked 794px x 1123px A4 sheet proportionally using CSS transform: scale(...)
 * so mobile and desktop viewports see identical typography, wrapping, and 1:1.414 aspect ratio.
 */
export const ScaledA4InvoicePreview = forwardRef<HTMLDivElement, ScaledA4InvoicePreviewProps>(
  function ScaledA4InvoicePreview({ invoice, settings, isPreviewFrame = false }, forwardedRef) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const sheetRef = useRef<HTMLDivElement | null>(null);
    const [scale, setScale] = useState(1);
    const [sheetHeight, setSheetHeight] = useState(A4_MIN_HEIGHT_PX);

    useImperativeHandle(forwardedRef, () => sheetRef.current as HTMLDivElement, []);

    useLayoutEffect(() => {
      const container = containerRef.current;
      const sheet = sheetRef.current;
      if (!container || !sheet) return;

      const updateMetrics = () => {
        const availableWidth = Math.max(0, container.clientWidth - 2);
        if (availableWidth > 0) {
          const nextScale = Math.min(1, availableWidth / A4_WIDTH_PX);
          setScale(Number(nextScale.toFixed(4)));
        }
        const measuredHeight = Math.max(
          A4_MIN_HEIGHT_PX,
          sheet.scrollHeight || sheet.offsetHeight || A4_MIN_HEIGHT_PX
        );
        setSheetHeight(measuredHeight);
      };

      updateMetrics();

      if (typeof ResizeObserver === 'undefined') {
        window.addEventListener('resize', updateMetrics);
        return () => window.removeEventListener('resize', updateMetrics);
      }

      const ro = new ResizeObserver(updateMetrics);
      ro.observe(container);
      ro.observe(sheet);
      return () => ro.disconnect();
    }, [invoice, settings]);

    const scaledWidth = Math.round(A4_WIDTH_PX * scale);
    const scaledHeight = Math.ceil(sheetHeight * scale);

    return (
      <div
        ref={containerRef}
        style={{
          width: '100%',
          display: 'flex',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            width: `${scaledWidth}px`,
            height: `${scaledHeight}px`,
            position: 'relative',
            overflow: 'hidden',
            backgroundColor: '#FFFFFF',
            border: '1px solid #CBD5E1',
            borderRadius: isPreviewFrame ? '4px' : '6px',
            boxShadow: isPreviewFrame
              ? '0 12px 32px rgba(15, 23, 42, 0.16)'
              : '0 6px 20px rgba(15, 23, 42, 0.08)',
            flexShrink: 0,
          }}
        >
          <div
            style={{
              width: `${A4_WIDTH_PX}px`,
              transform: scale < 1 ? `scale(${scale})` : 'none',
              transformOrigin: 'top left',
            }}
          >
            <A4InvoiceDocument
              ref={sheetRef}
              invoice={invoice}
              settings={settings}
              isPreviewFrame={isPreviewFrame}
            />
          </div>
        </div>
      </div>
    );
  }
);
