import { useEffect, useRef } from 'react';

interface QrCanvasProps {
  value: string;
  size?: number;
  className?: string;
}

export function QrCanvas({ value, size = 84, className = '' }: QrCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !value) return;
    let cancelled = false;
    canvas.dataset.qrReady = '0';
    void import('qrcode')
      .then((mod) => {
        if (cancelled || !canvasRef.current) return;
        const QRCode = mod.default || mod;
        QRCode.toCanvas(
          canvasRef.current,
          value,
          {
            width: size,
            margin: 1,
            color: {
              dark: '#0F172A',
              light: '#FFFFFF',
            },
          },
          (err) => {
            if (err) {
              console.error('QR render error:', err);
              return;
            }
            if (!cancelled && canvasRef.current) {
              canvasRef.current.dataset.qrReady = '1';
            }
          }
        );
      })
      .catch((err) => {
        console.error('Failed to load QR library:', err);
      });
    return () => {
      cancelled = true;
    };
  }, [value, size]);

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      data-qr-ready="0"
      style={{ width: `${size}px`, height: `${size}px`, backgroundColor: '#FFFFFF', borderRadius: '4px' }}
      className={className}
      aria-label={`QR code for ${value}`}
    />
  );
}
