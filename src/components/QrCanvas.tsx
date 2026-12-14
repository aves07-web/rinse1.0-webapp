import { useEffect, useRef } from 'react';
import QRCode from 'qrcode';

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
    canvas.dataset.qrReady = '0';
    QRCode.toCanvas(
      canvas,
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
        if (canvasRef.current) {
          canvasRef.current.dataset.qrReady = '1';
        }
      }
    );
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
