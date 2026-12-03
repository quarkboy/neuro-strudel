import {
  Code2,
  Eye,
  EyeOff,
  Mic,
  Minimize2,
  Play,
  Radio,
  ShieldAlert,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { VisualAccentColor, VisualConfig, VisualPreset } from '../neuro/actions';
import type { NeuroConnectionStatus } from '../neuro/client';
import type { LayerBlock } from '../strudel/layerManager';
import type { MusicalTelemetry } from '../strudel/telemetry';

export interface ActionToast {
  id: number;
  name: string;
  summary: string;
  success: boolean;
  source: 'neuro' | 'local-test';
  createdAt: number;
}

const PRESET_OPTIONS: VisualPreset[] = ['cyber', 'orbital', 'ribbon', 'minimal'];
const ACCENT_OPTIONS: Array<{ id: VisualAccentColor; label: string; hex: string }> = [
  { id: 'magenta', label: 'Magenta', hex: '#ff2e97' },
  { id: 'cyan', label: 'Cyan', hex: '#00f5d4' },
  { id: 'gold', label: 'Gold', hex: '#ffb703' },
  { id: 'violet', label: 'Violet', hex: '#a855f7' },
];

interface StageOverlayProps {
  stageMode: boolean;
  hudVisible: boolean;
  codeVisible: boolean;
  visuals: VisualConfig;
  bpm: number;
  isPlaying: boolean;
  vocalsReady: boolean;
  neuroStatus: NeuroConnectionStatus;
  characterName: string | null;
  layers: LayerBlock[];
  telemetry: MusicalTelemetry | null;
  toasts: ActionToast[];
  onUpdateVisuals: (update: Partial<VisualConfig>) => void;
  onToggleCodeVisible: () => void;
  onToggleHudVisible: () => void;
  onExitStage: () => void;
  onPlay: () => void;
  onStop: () => void;
  onPanicMute: () => void;
  onToggleLayerMute: (layer: LayerBlock) => void;
  onToggleLayerSolo: (layer: LayerBlock) => void;
}

export function StageOverlay({
  stageMode,
  hudVisible,
  codeVisible,
  visuals,
  bpm,
  isPlaying,
  vocalsReady,
  neuroStatus,
  characterName,
  layers,
  telemetry,
  toasts,
  onUpdateVisuals,
  onToggleCodeVisible,
  onToggleHudVisible,
  onExitStage,
  onPlay,
  onStop,
  onPanicMute,
  onToggleLayerMute,
  onToggleLayerSolo,
}: StageOverlayProps) {
  const telemetryByName = new Map(telemetry?.layers.map((l) => [l.name, l]) ?? []);

  return (
    <>
      {toasts.length > 0 && (
        <div
          className={`ns-toast-stack ${stageMode ? 'is-stage' : 'is-docked'}`}
          aria-live="polite"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`ns-action-toast ${toast.success ? 'is-ok' : 'is-err'}`}
            >
              <span className="ns-toast-badge">
                {toast.source === 'neuro' ? 'NEURO' : 'TEST'}
              </span>
              <span className="ns-toast-name">{toast.name}</span>
              <span className="ns-toast-msg">{toast.summary}</span>
            </div>
          ))}
        </div>
      )}

      {stageMode && !hudVisible && (
        <div className="ns-stage-peek-bar">
          <button
            type="button"
            className="ns-btn"
            onClick={onToggleHudVisible}
            title="Show Stage HUD"
          >
            <Eye size={13} />
            HUD
          </button>
          <button
            type="button"
            className="ns-btn"
            onClick={onExitStage}
            title="Exit Stage Mode (Ctrl+Shift+V)"
          >
            <Minimize2 size={13} />
            Studio
          </button>
        </div>
      )}

      {stageMode && hudVisible && (
        <div className="ns-stage-overlay">
          <div className="ns-stage-top">
            <div className="ns-stage-broadcast-card">
              <div className={`ns-onair-pill ${isPlaying ? 'is-live' : ''}`}>
                <span className="ns-onair-dot" />
                {isPlaying ? 'ON AIR' : 'STANDBY'}
              </div>
              <div className="ns-stage-title-block">
                <div className="ns-stage-title">{visuals.title}</div>
                <div className="ns-stage-meta">
                  <span className="ns-bpm-tag">{bpm} BPM</span>
                  <span
                    className={`ns-stage-sdk ${neuroStatus === 'connected' ? 'is-connected' : ''}`}
                  >
                    <Radio size={11} />
                    {neuroStatus === 'connected'
                      ? characterName || 'NEURO SDK'
                      : 'SDK STANDBY'}
                  </span>
                  {vocalsReady && (
                    <span className="ns-stage-vocals">
                      <Mic size={11} />
                      VOCALS GPU
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="ns-stage-controls">
              <div className="ns-stage-pill-group" role="group" aria-label="Visualizer Preset">
                {PRESET_OPTIONS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`ns-stage-chip-btn ${visuals.preset === p ? 'is-active' : ''}`}
                    onClick={() => onUpdateVisuals({ preset: p })}
                  >
                    {p}
                  </button>
                ))}
              </div>

              <div className="ns-stage-pill-group" role="group" aria-label="Accent Color">
                {ACCENT_OPTIONS.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    className={`ns-accent-dot-btn ${visuals.accentColor === a.id ? 'is-active' : ''}`}
                    style={{ '--dot-color': a.hex } as React.CSSProperties}
                    onClick={() => onUpdateVisuals({ accentColor: a.id })}
                    title={`Accent: ${a.label}`}
                    aria-label={`Accent ${a.label}`}
                  />
                ))}
              </div>

              <div className="ns-stage-pill-group">
                <button
                  type="button"
                  className={`ns-stage-chip-btn ${codeVisible ? 'is-active' : ''}`}
                  onClick={onToggleCodeVisible}
                  title="Toggle Code Overlay"
                >
                  <Code2 size={12} />
                  Code
                </button>
                <button
                  type="button"
                  className="ns-stage-chip-btn"
                  onClick={isPlaying ? onStop : onPlay}
                  title={isPlaying ? 'Stop (Ctrl+.)' : 'Play (Ctrl+Enter)'}
                >
                  {isPlaying ? <Square size={11} /> : <Play size={12} />}
                  {isPlaying ? 'Stop' : 'Play'}
                </button>
                <button
                  type="button"
                  className="ns-stage-chip-btn is-danger"
                  onClick={onPanicMute}
                  title="Panic Mute"
                >
                  <ShieldAlert size={12} />
                </button>
                <button
                  type="button"
                  className="ns-stage-chip-btn"
                  onClick={onToggleHudVisible}
                  title="Hide Stage HUD (Clean OBS feed)"
                >
                  <EyeOff size={12} />
                </button>
                <button
                  type="button"
                  className="ns-stage-chip-btn"
                  onClick={onExitStage}
                  title="Exit Stage Mode (Ctrl+Shift+V)"
                >
                  <Minimize2 size={12} />
                  Studio
                </button>
              </div>
            </div>
          </div>

          {layers.length > 0 && (
            <div className="ns-stage-bottom">
              <div className="ns-stage-layers">
                {layers.map((layer) => {
                  const tInfo = telemetryByName.get(layer.name);
                  const isVocal = layer.name.toLowerCase().startsWith('vocal');
                  const isMuted = layer.state === 'muted';
                  const isSolo = layer.state === 'solo';
                  return (
                    <div
                      key={layer.name}
                      className={`ns-stage-layer-pill ${isMuted ? 'is-muted' : ''} ${isSolo ? 'is-solo' : ''} ${isVocal ? 'is-vocal' : ''}`}
                    >
                      <button
                        type="button"
                        className="ns-stage-layer-main"
                        onClick={() => onToggleLayerMute(layer)}
                        title={isMuted ? `Unmute ${layer.name}` : `Mute ${layer.name}`}
                      >
                        {isVocal ? (
                          <Mic size={11} />
                        ) : isMuted ? (
                          <VolumeX size={11} />
                        ) : (
                          <Volume2 size={11} />
                        )}
                        <span>{layer.name}</span>
                        {tInfo && (
                          <span className="ns-stage-layer-ev">{tInfo.eventsPerCycle}/c</span>
                        )}
                      </button>
                      <button
                        type="button"
                        className={`ns-stage-solo-btn ${isSolo ? 'is-active' : ''}`}
                        onClick={() => onToggleLayerSolo(layer)}
                        title={isSolo ? `Unsolo ${layer.name}` : `Solo ${layer.name}`}
                      >
                        S
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </>
  );
}
