import { useEffect, useState } from 'react';
import { Maximize2, Play, ShieldAlert, Sparkles, Square, Volume2, VolumeX } from 'lucide-react';
import { audioSafetyChain, type AudioMetrics } from '../audio/safetyChain';
import type { VisualPreset } from '../neuro/actions';

interface TitleBarProps {
  sketchTitle: string;
  sketchBpm: number;
  isPlaying: boolean;
  volume: number;
  isMuted: boolean;
  visualPreset: VisualPreset;
  stageMode: boolean;
  onPlay: () => void;
  onStop: () => void;
  onPanicMute: () => void;
  onVolumeChange: (value: number) => void;
  onToggleMute: () => void;
  onCyclePreset: () => void;
  onToggleStageMode: () => void;
}

export function TitleBar({
  sketchTitle,
  sketchBpm,
  isPlaying,
  volume,
  isMuted,
  visualPreset,
  stageMode,
  onPlay,
  onStop,
  onPanicMute,
  onVolumeChange,
  onToggleMute,
  onCyclePreset,
  onToggleStageMode,
}: TitleBarProps) {
  const [metrics, setMetrics] = useState<AudioMetrics>(() => audioSafetyChain.getMetrics());

  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      setMetrics(audioSafetyChain.getMetrics());
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const rmsPct = Math.min(100, Math.round(metrics.rms * 180));
  const peakPct = Math.min(100, Math.round(metrics.peak * 115));

  return (
    <header className="ns-titlebar">
      <div className="ns-brand">
        <div className="ns-brand-badge">
          <span className="ns-brand-dot" />
          NEURO // STRUDEL
        </div>
        <div className="ns-sketch-pill">
          <strong>{sketchTitle}</strong>
          <span className="ns-bpm-tag">{sketchBpm} BPM</span>
        </div>
      </div>

      <div className="ns-transport-group">
        <button
          type="button"
          className="ns-btn ns-btn-play"
          onClick={onPlay}
          title="Evaluate and Play (Ctrl+Enter)"
        >
          <Play size={14} />
          {isPlaying ? 'Re-eval' : 'Play'}
        </button>

        <button
          type="button"
          className="ns-btn ns-btn-stop"
          onClick={onStop}
          title="Stop Playback (Ctrl+.)"
        >
          <Square size={13} />
          Stop
        </button>

        <button
          type="button"
          className="ns-btn ns-btn-panic"
          onClick={onPanicMute}
          title="Immediately mute master output and stop all patterns"
        >
          <ShieldAlert size={14} />
          PANIC MUTE
        </button>

        <button
          type="button"
          className="ns-btn"
          onClick={onCyclePreset}
          title="Cycle Visualizer Preset"
        >
          <Sparkles size={13} />
          {visualPreset.toUpperCase()}
        </button>

        <button
          type="button"
          className={`ns-btn ${stageMode ? 'ns-btn-play' : ''}`}
          onClick={onToggleStageMode}
          title="OBS Stage Mode (Ctrl+Shift+V)"
        >
          <Maximize2 size={13} />
          Stage
        </button>
      </div>

      <div className="ns-audio-controls">
        <div className="ns-volume-wrap">
          <button
            type="button"
            className={`ns-icon-btn ${isMuted ? 'is-muted' : ''}`}
            onClick={onToggleMute}
            title={isMuted ? 'Unmute Master' : 'Mute Master'}
          >
            {isMuted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={isMuted ? 0 : volume}
            onChange={(e) => onVolumeChange(parseFloat(e.target.value))}
            className="ns-slider"
            aria-label="Master Volume"
          />
          <span className="ns-vol-pct">{Math.round((isMuted ? 0 : volume) * 100)}%</span>
        </div>

        <div className="ns-meter-box" title={`Limiter reduction: ${metrics.limiterReductionDb.toFixed(1)} dB`}>
          <div className="ns-vu-bars">
            <div className="ns-vu-track">
              <div className="ns-vu-fill" style={{ width: `${rmsPct}%` }} />
            </div>
            <div className="ns-vu-track">
              <div className="ns-vu-peak" style={{ width: `${peakPct}%` }} />
            </div>
          </div>
          <div className={`ns-limiter-led ${metrics.isLimiting ? 'is-limiting' : ''}`}>
            <span className="ns-limiter-led-dot" />
            LIM
          </div>
        </div>
      </div>
    </header>
  );
}
