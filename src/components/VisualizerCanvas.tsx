import { useEffect, useRef } from 'react';
import { audioSafetyChain } from '../audio/safetyChain';
import type { VisualAccentColor, VisualPreset } from '../neuro/actions';
import type { LayerBlock } from '../strudel/layerManager';
import type { MusicalTelemetry } from '../strudel/telemetry';
import { VisualizerEngine, type VisualizerRenderState } from '../visuals/visualizerEngine';

interface VisualizerCanvasProps {
  preset: VisualPreset;
  accentColor: VisualAccentColor;
  isPlaying: boolean;
  bpm: number;
  layers: LayerBlock[];
  telemetry: MusicalTelemetry | null;
  impulseNonce: number;
  collapsed?: boolean;
  className?: string;
}

export function VisualizerCanvas({
  preset,
  accentColor,
  isPlaying,
  bpm,
  layers,
  telemetry,
  impulseNonce,
  collapsed = false,
  className,
}: VisualizerCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<VisualizerEngine | null>(null);
  const sizeRef = useRef<{ width: number; height: number; dpr: number }>({
    width: 800,
    height: 172,
    dpr: 1,
  });

  if (!engineRef.current) {
    engineRef.current = new VisualizerEngine();
  }

  const renderStateRef = useRef<VisualizerRenderState>({
    preset,
    accentColor,
    isPlaying,
    bpm,
    layers,
    telemetry,
  });

  renderStateRef.current = {
    preset,
    accentColor,
    isPlaying,
    bpm,
    layers,
    telemetry,
  };

  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;

  useEffect(() => {
    if (impulseNonce > 0) {
      engineRef.current?.triggerImpulse(0.9);
    }
  }, [impulseNonce]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const syncCanvasSize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(0, Math.floor(rect.width));
      const height = Math.max(0, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      if (width === 0 || height === 0) return;

      const pixelW = Math.round(width * dpr);
      const pixelH = Math.round(height * dpr);
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
      }
      sizeRef.current = { width, height, dpr };
    };

    syncCanvasSize();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => syncCanvasSize());
      resizeObserver.observe(container);
    } else {
      window.addEventListener('resize', syncCanvasSize);
    }

    let rafId = 0;
    const drawFrame = (nowMs: number) => {
      if (!collapsedRef.current) {
        const ctx = canvas.getContext('2d');
        const { width, height, dpr } = sizeRef.current;
        if (ctx && width > 0 && height > 0) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          engineRef.current?.render(
            ctx,
            width,
            height,
            audioSafetyChain.getAnalyser(),
            renderStateRef.current,
            nowMs,
          );
        }
      }
      rafId = requestAnimationFrame(drawFrame);
    };

    rafId = requestAnimationFrame(drawFrame);

    return () => {
      cancelAnimationFrame(rafId);
      if (resizeObserver) {
        resizeObserver.disconnect();
      } else {
        window.removeEventListener('resize', syncCanvasSize);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={className ? `ns-visualizer-canvas-wrap ${className}` : 'ns-visualizer-canvas-wrap'}
    >
      <canvas ref={canvasRef} className="ns-visualizer-canvas" />
    </div>
  );
}
