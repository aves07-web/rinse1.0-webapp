import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CameraOff,
  CheckCircle2,
  FileText,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  SwitchCamera,
  X,
} from 'lucide-react';
import { ErpState, OrderStage } from '../types/erp';
import { formatMoney } from '../utils/accounting';
import { LIVE_ORDER_STAGES, lookupLiveRecordByQr, parseQrLookupCode } from '../utils/qrOrderLookup';
import { getOrderStageBadgeStyle } from '../utils/theme';

interface QrScannerModalProps {
  open: boolean;
  initialCode?: string;
  state: ErpState;
  canUpdateStage?: boolean;
  onClose: () => void;
  onAdvanceStage?: (orderId: string, nextStage: OrderStage, note?: string) => void;
  onOpenDocument?: (type: 'invoice' | 'token', id: string) => void;
}

type CameraStatus = 'idle' | 'starting' | 'active' | 'denied' | 'unavailable' | 'stopped';

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

export function QrScannerModal({
  open,
  initialCode = '',
  state,
  canUpdateStage = true,
  onClose,
  onAdvanceStage,
  onOpenDocument,
}: QrScannerModalProps) {
  const sym = state.settings.currencySymbol;
  const theme = state.settings.appearanceTheme || 'colorful';

  const [manualInput, setManualInput] = useState(initialCode);
  const [scannedRawCode, setScannedRawCode] = useState(initialCode);
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [cameraError, setCameraError] = useState('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [scanPulse, setScanPulse] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const scanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastFrameScanRef = useRef<number>(0);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraStatus('stopped');
  }, []);

  useEffect(() => {
    if (open) {
      if (initialCode) {
        setScannedRawCode(initialCode);
        setManualInput(parseQrLookupCode(initialCode));
      }
    } else {
      stopCamera();
    }
  }, [open, initialCode, stopCamera]);

  const handleDetectedCode = useCallback(
    (rawValue: string) => {
      const cleaned = parseQrLookupCode(rawValue);
      if (!cleaned) return;
      setScannedRawCode(rawValue);
      setManualInput(cleaned);
      setScanPulse(true);
      setTimeout(() => setScanPulse(false), 900);
      stopCamera();
    },
    [stopCamera]
  );

  const startCamera = useCallback(
    async (mode: 'environment' | 'user' = facingMode) => {
      stopCamera();
      setCameraError('');
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraStatus('unavailable');
        setCameraError('Camera access is not supported in this browser context. Use manual Order/Invoice ID lookup below.');
        return;
      }

      setCameraStatus('starting');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: mode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setCameraStatus('active');

        const detector =
          typeof window !== 'undefined' && typeof window.BarcodeDetector === 'function'
            ? new window.BarcodeDetector({ formats: ['qr_code'] })
            : null;

        const tick = async () => {
          const video = videoRef.current;
          if (!video || !streamRef.current) return;
          const now = performance.now();
          if (
            video.readyState >= 2 &&
            video.videoWidth > 0 &&
            video.videoHeight > 0 &&
            now - lastFrameScanRef.current >= 120
          ) {
            lastFrameScanRef.current = now;
            try {
              if (detector) {
                const codes = await detector.detect(video);
                const hit = codes.find((c) => c.rawValue?.trim())?.rawValue;
                if (hit) {
                  handleDetectedCode(hit);
                  return;
                }
              }
              // jsQR fallback (also runs if BarcodeDetector missed or is absent)
              let canvas = scanCanvasRef.current;
              if (!canvas) {
                canvas = document.createElement('canvas');
                scanCanvasRef.current = canvas;
              }
              const maxDim = 640;
              const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
              const w = Math.max(1, Math.round(video.videoWidth * scale));
              const h = Math.max(1, Math.round(video.videoHeight * scale));
              if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
              }
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(video, 0, 0, w, h);
                const imgData = ctx.getImageData(0, 0, w, h);
                const decoded = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
                if (decoded?.data?.trim()) {
                  handleDetectedCode(decoded.data);
                  return;
                }
              }
            } catch {
              // ignore transient frame read errors
            }
          }
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const denied =
          msg.toLowerCase().includes('permission') ||
          msg.toLowerCase().includes('denied') ||
          msg.toLowerCase().includes('notallowed');
        setCameraStatus(denied ? 'denied' : 'unavailable');
        setCameraError(
          denied
            ? 'Camera permission was denied. Allow camera access or look up any Order/Invoice ID below.'
            : 'No accessible camera detected on this device. Use manual Order/Invoice ID lookup below.'
        );
      }
    },
    [facingMode, handleDetectedCode, stopCamera]
  );

  // Auto-start camera when opened without an initial `?scan=` code
  useEffect(() => {
    if (!open) return;
    if (!initialCode) {
      startCamera(facingMode);
    } else {
      setCameraStatus('stopped');
    }
    return () => {
      stopCamera();
    };
  }, [open]);

  const liveResult = useMemo(
    () => lookupLiveRecordByQr(scannedRawCode, state),
    [scannedRawCode, state]
  );

  const recentOrders = useMemo(
    () => state.orders.filter((o) => !o.isOpening).slice(0, 5),
    [state.orders]
  );

  if (!open) return null;

  const currentStage = liveResult?.order?.stage;
  const activeStageIndex =
    currentStage === 'New order'
      ? 0
      : currentStage
      ? LIVE_ORDER_STAGES.indexOf(currentStage)
      : -1;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white/95 backdrop-blur-sm border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-[#0071E3] flex items-center justify-center">
              <QrCode className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                QR Scanner &amp; Live Order Status
              </h2>
              <p className="text-xs text-slate-500">
                Scan a thermal token or invoice QR to view live stage, items &amp; payment status
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close scanner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Manual Lookup + Camera Controls */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            {/* Live Camera Box */}
            <div className="md:col-span-6 space-y-2.5">
              <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-[4/3] flex items-center justify-center border border-slate-200">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${
                    cameraStatus === 'active' ? 'block' : 'hidden'
                  }`}
                />
                {cameraStatus === 'active' && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="w-44 h-44 border-2 border-emerald-400/90 rounded-xl shadow-[0_0_0_9999px_rgba(15,23,42,0.38)]" />
                  </div>
                )}
                {cameraStatus !== 'active' && (
                  <div className="p-5 text-center space-y-2 text-slate-300">
                    {cameraStatus === 'starting' ? (
                      <>
                        <RefreshCw className="w-7 h-7 mx-auto animate-spin text-blue-400" />
                        <p className="text-xs font-medium">Starting camera…</p>
                      </>
                    ) : (
                      <>
                        <CameraOff className="w-7 h-7 mx-auto text-slate-400" />
                        <p className="text-xs leading-relaxed text-slate-300">
                          {cameraError ||
                            (scannedRawCode
                              ? 'Camera paused after scan. Tap Start Camera to scan another QR.'
                              : 'Camera is paused. Tap Start Camera to scan a token or invoice QR.')}
                        </p>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {cameraStatus === 'active' ? (
                  <>
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-800 text-xs font-medium hover:bg-slate-200 inline-flex items-center gap-1.5"
                    >
                      <CameraOff className="w-3.5 h-3.5" />
                      Stop Camera
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const nextMode = facingMode === 'environment' ? 'user' : 'environment';
                        setFacingMode(nextMode);
                        startCamera(nextMode);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-800 text-xs font-medium hover:bg-slate-200 inline-flex items-center gap-1.5"
                    >
                      <SwitchCamera className="w-3.5 h-3.5" />
                      Switch Camera
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => startCamera(facingMode)}
                    className="px-3.5 py-1.5 rounded-lg bg-[#0071E3] text-white text-xs font-medium hover:bg-[#005BB5] inline-flex items-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    {scannedRawCode ? 'Scan Another QR' : 'Start Camera'}
                  </button>
                )}
              </div>
            </div>

            {/* Manual Search + Quick Recent */}
            <div className="md:col-span-6 space-y-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!manualInput.trim()) return;
                  setScannedRawCode(manualInput.trim());
                }}
                className="space-y-2"
              >
                <label className="block text-xs font-semibold text-slate-700">
                  Manual Order / Invoice Lookup
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={manualInput}
                      onChange={(e) => setManualInput(e.target.value)}
                      placeholder="Enter Order ID, Invoice ID, or paste QR link"
                      className="w-full pl-8 pr-3 py-2 text-xs font-mono rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:border-[#0071E3]"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                  >
                    Lookup
                  </button>
                </div>
              </form>

              {recentOrders.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-slate-500">Quick Recent Orders</p>
                  <div className="flex flex-wrap gap-1.5">
                    {recentOrders.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        onClick={() => {
                          setManualInput(o.id);
                          setScannedRawCode(o.id);
                          stopCamera();
                        }}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-200 text-[11px] font-mono text-slate-700"
                      >
                        {o.id}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {scannedRawCode && !liveResult && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">No matching Order or Invoice found</p>
                    <p className="text-[11px] text-amber-800 mt-0.5 font-mono break-all">
                      Scanned code: {parseQrLookupCode(scannedRawCode) || scannedRawCode}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Live Order / Invoice Result Card */}
          {liveResult && (
            <div
              className={`rounded-2xl border p-4 sm:p-5 space-y-4 transition-colors ${
                scanPulse ? 'border-emerald-400 bg-emerald-50/30' : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold font-mono text-slate-900">
                      {liveResult.order?.id || liveResult.invoice?.id}
                    </span>
                    {liveResult.invoice && liveResult.order && (
                      <span className="text-xs font-mono text-slate-500">
                        · {liveResult.invoice.id}
                      </span>
                    )}
                    {liveResult.order ? (
                      <span
                        className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-md ${getOrderStageBadgeStyle(
                          liveResult.order.stage,
                          theme
                        )}`}
                      >
                        {liveResult.currentStageLabel}
                      </span>
                    ) : (
                      <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-blue-100 text-blue-800">
                        {liveResult.currentStageLabel}
                      </span>
                    )}
                    {liveResult.hasReturnedException && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-rose-100 text-rose-800">
                        Returned Item Flag
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-medium text-slate-800 mt-1">
                    {liveResult.order?.customerName || liveResult.invoice?.customerName}
                    {(liveResult.customer?.phone || liveResult.invoice?.customerPhone) && (
                      <span className="text-xs text-slate-500 font-normal ml-2">
                        {liveResult.customer?.phone || liveResult.invoice?.customerPhone}
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {liveResult.invoice && onOpenDocument && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenDocument('invoice', liveResult.invoice!.id);
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-100 inline-flex items-center gap-1.5"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      Invoice
                    </button>
                  )}
                  {liveResult.order && onOpenDocument && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenDocument('token', liveResult.order!.id);
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-medium hover:bg-slate-100 inline-flex items-center gap-1.5"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Thermal Token
                    </button>
                  )}
                  {canUpdateStage &&
                    liveResult.order &&
                    liveResult.nextStage &&
                    onAdvanceStage && (
                      <button
                        type="button"
                        onClick={() =>
                          onAdvanceStage(
                            liveResult.order!.id,
                            liveResult.nextStage!,
                            'Updated via Live QR Scanner'
                          )
                        }
                        className="px-3 py-1.5 rounded-lg bg-[#0071E3] text-white text-xs font-medium hover:bg-[#005BB5] inline-flex items-center gap-1.5"
                      >
                        Move to {liveResult.nextStage}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                </div>
              </div>

              {/* 5-Stage Live Progress Bar */}
              {liveResult.order && (
                <div className="bg-white rounded-xl border border-slate-200 p-3">
                  <div className="grid grid-cols-5 gap-1.5">
                    {LIVE_ORDER_STAGES.map((stage, idx) => {
                      const reached = activeStageIndex >= idx;
                      const current = activeStageIndex === idx;
                      return (
                        <div key={stage} className="space-y-1 text-center">
                          <div
                            className={`h-2 rounded-full transition-colors ${
                              reached
                                ? current
                                  ? 'bg-[#0071E3]'
                                  : 'bg-emerald-500'
                                : 'bg-slate-200'
                            }`}
                          />
                          <p
                            className={`text-[10px] leading-tight ${
                              current
                                ? 'font-bold text-[#0071E3]'
                                : reached
                                ? 'font-medium text-emerald-700'
                                : 'text-slate-400'
                            }`}
                          >
                            {stage}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs tabular-nums">
                <div className="bg-white rounded-xl border border-slate-200 p-3">
                  <p className="text-[11px] text-slate-500">Garments</p>
                  <p className="font-semibold text-slate-900 mt-0.5">
                    {liveResult.totalOrderedPieces} pcs
                    {liveResult.totalDeliveredPieces > 0
                      ? ` (${liveResult.totalDeliveredPieces} del.)`
                      : ''}
                  </p>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-3">
                  <p className="text-[11px] text-slate-500">Order Total</p>
                  <p className="font-semibold font-mono text-slate-900 mt-0.5">
                    {formatMoney(liveResult.grandTotal, sym)}
                  </p>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-3">
                  <p className="text-[11px] text-slate-500">Received</p>
                  <p className="font-semibold font-mono text-emerald-700 mt-0.5">
                    {formatMoney(liveResult.paidAmount, sym)}
                  </p>
                </div>
                <div className="bg-white rounded-xl border border-slate-200 p-3">
                  <p className="text-[11px] text-slate-500">Balance Due</p>
                  <p
                    className={`font-semibold font-mono mt-0.5 ${
                      liveResult.dueAmount > 0.01 ? 'text-rose-600' : 'text-emerald-700'
                    }`}
                  >
                    {formatMoney(liveResult.dueAmount, sym)}
                  </p>
                </div>
              </div>

              {/* Exceptions & Stage Timeline */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-1.5">
                  <p className="font-semibold text-slate-700">Items &amp; Exceptions</p>
                  <div className="max-h-32 overflow-y-auto space-y-1">
                    {(liveResult.order?.lines || []).map((ln) => (
                      <div key={ln.id} className="flex justify-between text-[11px] text-slate-700">
                        <span>
                          {ln.productName} · {ln.serviceName}
                        </span>
                        <span className="font-mono">x{ln.quantityOrdered}</span>
                      </div>
                    ))}
                    {!liveResult.order &&
                      (liveResult.invoice?.lines || []).map((ln, idx) => (
                        <div key={idx} className="flex justify-between text-[11px] text-slate-700">
                          <span>
                            {ln.productName} · {ln.serviceName}
                          </span>
                          <span className="font-mono">x{ln.quantity}</span>
                        </div>
                      ))}
                  </div>
                  {liveResult.order && liveResult.order.exceptions.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 space-y-1">
                      {liveResult.order.exceptions.map((ex) => (
                        <div
                          key={ex.id}
                          className="text-[11px] flex items-center justify-between text-rose-700"
                        >
                          <span>
                            {ex.type}: {ex.productName} ({ex.qty}) — {ex.reason}
                          </span>
                          <span className="font-medium">
                            {ex.resolved ? 'Resolved' : 'Open'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-1.5">
                  <p className="font-semibold text-slate-700">Live Stage History</p>
                  {liveResult.order && liveResult.order.stageHistory.length > 0 ? (
                    <div className="max-h-32 overflow-y-auto space-y-1.5">
                      {liveResult.order.stageHistory.map((ev, i) => (
                        <div key={i} className="flex items-start gap-2 text-[11px]">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <div>
                            <span className="font-medium text-slate-900">{ev.stage}</span>
                            <span className="text-slate-500">
                              {' '}
                              · {new Date(ev.timestamp).toLocaleString()} · {ev.user}
                            </span>
                            {ev.note && <p className="text-slate-500">{ev.note}</p>}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      Issued on{' '}
                      {liveResult.invoice
                        ? new Date(liveResult.invoice.issuedAt).toLocaleString()
                        : '—'}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
