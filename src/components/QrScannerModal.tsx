import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Camera,
  CameraOff,
  CheckCircle2,
  FileText,
  Minus,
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
import { MobileSheetDragBar } from './MobileSheetDragBar';
import { useBottomSheetPull } from '../hooks/useBottomSheetPull';

interface QrScannerModalProps {
  open: boolean;
  minimized?: boolean;
  initialCode?: string;
  state: ErpState;
  canUpdateStage?: boolean;
  onMinimize?: () => void;
  onClose: () => void;
  onLookupMatchChange?: (matched: boolean) => void;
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
  minimized = false,
  initialCode = '',
  state,
  canUpdateStage = true,
  onMinimize,
  onClose,
  onLookupMatchChange,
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

  // Pause camera whenever minimized to save battery & camera LED
  useEffect(() => {
    if (minimized) {
      stopCamera();
    }
  }, [minimized, stopCamera]);

  // Escape key minimizes floating scanner (or closes if no minimize handler)
  useEffect(() => {
    if (!open || minimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (onMinimize) onMinimize();
        else {
          stopCamera();
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, minimized, onMinimize, onClose, stopCamera]);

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
        setCameraError(
          'Camera access is not supported in this browser context. Use manual Order/Invoice ID lookup below.'
        );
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
                const jsQRMod = await import('jsqr');
                const jsQR = jsQRMod.default || jsQRMod;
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

  useEffect(() => {
    if (!open || minimized) return;
    if (!initialCode && !scannedRawCode) {
      startCamera(facingMode);
    } else {
      setCameraStatus('stopped');
    }
    return () => {
      stopCamera();
    };
  }, [open, minimized]);

  const liveResult = useMemo(
    () => lookupLiveRecordByQr(scannedRawCode, state),
    [scannedRawCode, state]
  );

  useEffect(() => {
    onLookupMatchChange?.(Boolean(liveResult));
  }, [liveResult, onLookupMatchChange]);

  const recentOrders = useMemo(
    () => state.orders.filter((o) => !o.isOpening).slice(0, 5),
    [state.orders]
  );

  const dismissScanner = useCallback(() => {
    if (onMinimize) {
      onMinimize();
    } else {
      onClose();
    }
  }, [onMinimize, onClose]);

  const pull = useBottomSheetPull({
    isOpen: open && !minimized,
    onDismiss: dismissScanner,
  });

  if (!open) return null;

  const currentStage = liveResult?.order?.stage;
  const activeStageIndex =
    currentStage === 'New order'
      ? 0
      : currentStage
      ? LIVE_ORDER_STAGES.indexOf(currentStage)
      : -1;

  return (
    <div
      className={`no-print fixed inset-0 z-50 transition-opacity duration-200 ${
        minimized ? 'pointer-events-none opacity-0' : 'pointer-events-auto opacity-100'
      }`}
      aria-hidden={minimized}
    >
      {/* Click-outside backdrop smoothly minimizes floating scanner */}
      {!minimized && (
        <div
          className="fixed inset-0 bg-slate-950/30 dark:bg-black/55 md:backdrop-blur-[2px]"
          onClick={() => {
            if (onMinimize) onMinimize();
            else {
              stopCamera();
              onClose();
            }
          }}
        />
      )}

      {/* Floating Glass Scanner Window (pull-to-dismiss bottom sheet on mobile, floating card on desktop) */}
      <div
        data-state={minimized ? 'minimized' : 'expanded'}
        role="dialog"
        aria-modal={!minimized}
        aria-label="QR Scanner and Live Order Status"
        onClick={(e) => e.stopPropagation()}
        style={pull.sheetStyle}
        className="floating-window-panel liquid-glass-elevated fixed max-md:inset-x-0 max-md:bottom-0 max-md:rounded-t-[28px] max-md:rounded-b-none max-md:pb-[env(safe-area-inset-bottom,0px)] sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-[680px] md:bottom-[calc(86px+env(safe-area-inset-bottom,0px))] z-10 max-md:max-h-[90dvh] max-h-[82vh] overflow-y-auto md:rounded-[28px]"
      >
        <MobileSheetDragBar dragHandlers={pull.dragHandlers} onDismiss={dismissScanner} />

        {/* Header */}
        <div className="sticky top-0 z-10 liquid-glass-subtle border-b border-slate-200/70 dark:border-white/12 px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-blue-500/12 dark:bg-sky-500/20 text-[#0071E3] dark:text-sky-300 flex items-center justify-center shrink-0">
              <QrCode className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                QR Scanner &amp; Live Order Status
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                Scan token or invoice QR to inspect live stage &amp; balance
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onMinimize && (
              <button
                type="button"
                onClick={onMinimize}
                className="w-10 h-10 rounded-xl liquid-glass-subtle text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white flex items-center justify-center transition-[transform,background-color,border-color,color] active:scale-[0.95]"
                aria-label="Minimize scanner to dock"
                title="Minimize to dock (Esc)"
              >
                <Minus className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="w-10 h-10 rounded-xl liquid-glass-subtle text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center justify-center transition-[transform,background-color,border-color,color] active:scale-[0.95]"
              aria-label="Close scanner"
              title="Close scanner"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* Manual Lookup + Camera Controls */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
            {/* Live Camera Box */}
            <div className="md:col-span-6 space-y-2.5">
              <div className="relative rounded-2xl overflow-hidden bg-slate-950 aspect-[4/3] flex items-center justify-center border border-slate-200/80 dark:border-white/15">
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
                    <div className="w-40 h-40 border-2 border-emerald-400/90 rounded-2xl shadow-[0_0_0_9999px_rgba(15,23,42,0.38)]" />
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
                      className="min-h-[44px] px-3.5 py-2 rounded-xl btn-secondary text-xs font-medium inline-flex items-center gap-1.5 active:scale-[0.98]"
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
                      className="min-h-[44px] px-3.5 py-2 rounded-xl btn-secondary text-xs font-medium inline-flex items-center gap-1.5 active:scale-[0.98]"
                    >
                      <SwitchCamera className="w-3.5 h-3.5" />
                      Switch Camera
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => startCamera(facingMode)}
                    className="min-h-[44px] px-4 py-2 rounded-xl btn-primary text-xs font-semibold inline-flex items-center gap-1.5"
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
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Manual Order / Invoice Lookup
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={manualInput}
                      onChange={(e) => setManualInput(e.target.value)}
                      placeholder="Order ID, Invoice ID, or QR link"
                      className="w-full min-h-[44px] pl-9 pr-3 py-2 text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#0071E3]"
                    />
                  </div>
                  <button
                    type="submit"
                    className="min-h-[44px] px-4 py-2 rounded-xl btn-primary text-xs font-semibold active:scale-[0.98] transition-[transform,background-color,border-color,color]"
                  >
                    Lookup
                  </button>
                </div>
              </form>

              {recentOrders.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Quick Recent Orders
                  </p>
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
                        className="min-h-[38px] px-3 py-1.5 rounded-xl liquid-glass-subtle hover:border-[#0071E3]/60 text-[11px] font-mono text-slate-700 dark:text-slate-200 transition-colors active:scale-[0.97]"
                      >
                        {o.id}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {scannedRawCode && !liveResult && (
                <div className="rounded-xl border border-amber-300/70 dark:border-amber-400/30 bg-amber-50/90 dark:bg-amber-500/12 p-3 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">No matching Order or Invoice found</p>
                    <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5 font-mono break-all">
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
              className={`rounded-2xl border p-4 space-y-4 transition-colors duration-200 ${
                scanPulse
                  ? 'border-emerald-400 bg-emerald-500/10'
                  : 'liquid-glass-subtle'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold font-mono text-slate-900 dark:text-white">
                      {liveResult.order?.id || liveResult.invoice?.id}
                    </span>
                    {liveResult.invoice && liveResult.order && (
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        · {liveResult.invoice.id}
                      </span>
                    )}
                    {liveResult.order ? (
                      <span className={getOrderStageBadgeStyle(liveResult.order.stage, theme)}>
                        {liveResult.currentStageLabel}
                      </span>
                    ) : (
                      <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-md bg-blue-500/15 text-blue-800 dark:text-sky-300 transition-colors duration-200">
                        {liveResult.currentStageLabel}
                      </span>
                    )}
                    {liveResult.hasReturnedException && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-800 dark:text-rose-300">
                        Returned Item Flag
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-medium text-slate-800 dark:text-slate-100 mt-1">
                    {liveResult.order?.customerName || liveResult.invoice?.customerName}
                    {(liveResult.customer?.phone || liveResult.invoice?.customerPhone) && (
                      <span className="text-xs text-slate-500 dark:text-slate-400 font-normal ml-2">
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
                        if (onMinimize) onMinimize();
                        else onClose();
                      }}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl btn-secondary text-xs font-medium inline-flex items-center gap-1.5"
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
                        if (onMinimize) onMinimize();
                        else onClose();
                      }}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl btn-secondary text-xs font-medium inline-flex items-center gap-1.5"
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
                        className="min-h-[40px] px-3.5 py-1.5 rounded-xl btn-primary text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        Move to {liveResult.nextStage}
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                </div>
              </div>

              {/* 5-Stage Live Progress Bar */}
              {liveResult.order && (
                <div className="liquid-glass-subtle rounded-xl p-3">
                  <div className="max-md:flex max-md:gap-2 max-md:overflow-x-auto max-md:overscroll-x-contain glass-scroll-strip md:grid md:grid-cols-5 md:gap-1.5">
                    {LIVE_ORDER_STAGES.map((stage, idx) => {
                      const reached = activeStageIndex >= idx;
                      const current = activeStageIndex === idx;
                      return (
                        <div key={stage} className="space-y-1 text-center max-md:min-w-[88px] max-md:shrink-0">
                          <div
                            className={`h-2 rounded-full transition-colors duration-200 ${
                              reached
                                ? current
                                  ? 'bg-[#1677E8]'
                                  : 'bg-emerald-500'
                                : 'bg-slate-300/60 dark:bg-white/12'
                            }`}
                          />
                          <p
                            className={`text-[10px] leading-tight transition-colors duration-200 ${
                              current
                                ? 'font-bold text-[#1677E8] dark:text-sky-300'
                                : reached
                                ? 'font-medium text-emerald-700 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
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
                <div className="liquid-glass-subtle rounded-xl p-3">
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">Garments</p>
                  <p className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {liveResult.totalOrderedPieces} pcs
                    {liveResult.totalDeliveredPieces > 0
                      ? ` (${liveResult.totalDeliveredPieces} del.)`
                      : ''}
                  </p>
                </div>
                <div className="liquid-glass-subtle rounded-xl p-3">
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">Order Total</p>
                  <p className="font-semibold font-mono text-slate-900 dark:text-slate-100 mt-0.5">
                    {formatMoney(liveResult.grandTotal, sym)}
                  </p>
                </div>
                <div className="liquid-glass-subtle rounded-xl p-3">
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">Received</p>
                  <p className="font-semibold font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
                    {formatMoney(liveResult.paidAmount, sym)}
                  </p>
                </div>
                <div className="liquid-glass-subtle rounded-xl p-3">
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">Balance Due</p>
                  <p
                    className={`font-semibold font-mono mt-0.5 ${
                      liveResult.dueAmount > 0.01
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {formatMoney(liveResult.dueAmount, sym)}
                  </p>
                </div>
              </div>

              {/* Exceptions & Stage Timeline */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="liquid-glass-subtle rounded-xl p-3 space-y-1.5">
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    Items &amp; Exceptions
                  </p>
                  <div className="max-h-28 overflow-y-auto space-y-1">
                    {(liveResult.order?.lines || []).map((ln) => (
                      <div
                        key={ln.id}
                        className="flex justify-between text-[11px] text-slate-700 dark:text-slate-300"
                      >
                        <span>
                          {ln.productName} · {ln.serviceName}
                        </span>
                        <span className="font-mono tabular-nums">x{ln.quantityOrdered}</span>
                      </div>
                    ))}
                    {!liveResult.order &&
                      (liveResult.invoice?.lines || []).map((ln, idx) => (
                        <div
                          key={idx}
                          className="flex justify-between text-[11px] text-slate-700 dark:text-slate-300"
                        >
                          <span>
                            {ln.productName} · {ln.serviceName}
                          </span>
                          <span className="font-mono tabular-nums">x{ln.quantity}</span>
                        </div>
                      ))}
                  </div>
                  {liveResult.order && liveResult.order.exceptions.length > 0 && (
                    <div className="pt-2 border-t border-white/25 dark:border-white/12 space-y-1">
                      {liveResult.order.exceptions.map((ex) => (
                        <div
                          key={ex.id}
                          className="text-[11px] flex items-center justify-between text-rose-700 dark:text-rose-300"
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

                <div className="liquid-glass-subtle rounded-xl p-3 space-y-1.5">
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    Live Stage History
                  </p>
                  {liveResult.order && liveResult.order.stageHistory.length > 0 ? (
                    <div className="max-h-28 overflow-y-auto space-y-1.5">
                      {liveResult.order.stageHistory.map((ev, i) => (
                        <div key={i} className="flex items-start gap-2 text-[11px]">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                          <div>
                            <span className="font-medium text-slate-900 dark:text-slate-100">
                              {ev.stage}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">
                              {' '}
                              · {new Date(ev.timestamp).toLocaleString()} · {ev.user}
                            </span>
                            {ev.note && (
                              <p className="text-slate-500 dark:text-slate-400">{ev.note}</p>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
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
