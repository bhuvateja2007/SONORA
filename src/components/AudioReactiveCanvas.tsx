import { useEffect, useRef } from 'react';
import { audioEngine } from '../audio/audioEngine';
import { useMotionPreferences } from '../utils/useMotionPreferences';

interface AudioReactiveCanvasProps {
  isPlaying: boolean;
  accentColor?: string;
  mode?: 'waveform' | 'spectrum' | 'dual';
  height?: number;
  className?: string;
}

/**
 * Lightweight, zero-rerender HTML5 Canvas visualizer driven directly by Web Audio API
 * AnalyserNode (`getByteTimeDomainData` & `getByteFrequencyData`).
 * Automatically pauses its requestAnimationFrame loop when:
 * - `isPlaying` is false
 * - `document.hidden` is true (Page Visibility API)
 * - `prefers-reduced-motion` is enabled (renders a calm static baseline)
 */
export function AudioReactiveCanvas({
  isPlaying,
  accentColor = '#FF7138',
  mode = 'dual',
  height = 56,
  className = '',
}: AudioReactiveCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { shouldAnimate } = useMotionPreferences();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 320;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);

    const freqBuffer = new Uint8Array(new ArrayBuffer(32));
    const timeBuffer = new Uint8Array(new ArrayBuffer(32));
    let rafId = 0;

    const drawStaticBaseline = () => {
      ctx.clearRect(0, 0, width, height);
      const barCount = 24;
      const gap = 4;
      const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

      for (let i = 0; i < barCount; i++) {
        const x = i * (barWidth + gap);
        const h = isPlaying ? 8 + ((i * 5) % 14) : 4;
        const y = (height - h) / 2;
        ctx.fillStyle = accentColor;
        ctx.globalAlpha = isPlaying ? 0.45 : 0.22;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, h, 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    if (!isPlaying || !shouldAnimate) {
      drawStaticBaseline();
      return;
    }

    const renderFrame = () => {
      ctx.clearRect(0, 0, width, height);

      const hasFreq = audioEngine.getFrequencyData(freqBuffer);
      const hasTime = audioEngine.getTimeDomainData(timeBuffer);

      if (!hasFreq && !hasTime) {
        drawStaticBaseline();
        return;
      }

      if (mode === 'spectrum' || mode === 'dual') {
        const barCount = 24;
        const gap = 4;
        const barWidth = Math.max(2, (width - gap * (barCount - 1)) / barCount);

        for (let i = 0; i < barCount; i++) {
          const raw = freqBuffer[i] ?? 0;
          const norm = raw / 255;
          const barHeight = Math.max(4, norm * (height - 8));
          const x = i * (barWidth + gap);
          const y = height - barHeight;

          ctx.fillStyle = accentColor;
          ctx.globalAlpha = 0.25 + norm * 0.7;
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barHeight, 2);
          ctx.fill();
        }
      }

      if (mode === 'waveform' || mode === 'dual') {
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = accentColor;
        ctx.lineWidth = mode === 'dual' ? 1.5 : 2;
        ctx.globalAlpha = mode === 'dual' ? 0.85 : 0.95;

        const sliceWidth = width / (timeBuffer.length - 1);
        for (let i = 0; i < timeBuffer.length; i++) {
          const sample = (timeBuffer[i] - 128) / 128;
          const x = i * sliceWidth;
          const y = height / 2 + sample * (height * 0.38);
          if (i === 0) {
            ctx.moveTo(x, y);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
        ctx.restore();
      }

      ctx.globalAlpha = 1;
      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, shouldAnimate, accentColor, mode, height]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height: `${height}px` }}
      className={`w-full block pointer-events-none ${className}`}
      aria-hidden="true"
    />
  );
}
