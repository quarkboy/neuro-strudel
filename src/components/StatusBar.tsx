import { Activity, Cpu, Download, Mic, Radio, ShieldCheck, Volume2 } from 'lucide-react';
import type { ActionExecutedEvent, NeuroConnectionStatus } from '../neuro/client';
import type { SamplePackStatus } from '../strudel/engine';
import type { NeuroSynthHealth } from '../strudel/neuroSynthClient';
import type { MusicalTelemetry } from '../strudel/telemetry';

interface StatusBarProps {
  isPlaying: boolean;
  audioState: AudioContextState;
  isMuted: boolean;
  samplePackStatus: SamplePackStatus;
  telemetry: MusicalTelemetry | null;
  neuroStatus: NeuroConnectionStatus;
  characterName: string | null;
  lastNeuroAction: ActionExecutedEvent | null;
  vocalsReady?: boolean;
  vocalHealth?: NeuroSynthHealth | null;
  onDownloadVocalModels?: () => void;
}

export function StatusBar({
  isPlaying,
  audioState,
  isMuted,
  samplePackStatus,
  telemetry,
  neuroStatus,
  characterName,
  lastNeuroAction,
  vocalsReady = false,
  vocalHealth = null,
  onDownloadVocalModels,
}: StatusBarProps) {
  const sdkLabel =
    neuroStatus === 'connected'
      ? characterName
        ? `CONNECTED (${characterName})`
        : 'CONNECTED'
      : neuroStatus.toUpperCase();

  const modelsReady = Boolean(vocalHealth ? vocalHealth.models_ready ?? vocalHealth.status === 'ok' : vocalsReady);
  const dlState = vocalHealth?.download?.state;
  const dlProgress = vocalHealth?.download?.progress ?? 0;
  const isDownloading = dlState === 'downloading' || dlState === 'extracting';
  const isGpuProvider =
    vocalHealth?.provider === 'CUDAExecutionProvider' ||
    vocalHealth?.provider === 'DmlExecutionProvider';

  return (
    <footer className="ns-statusbar">
      <div className="ns-status-group">
        <span className={`ns-status-item ${isPlaying ? 'is-cyan' : 'is-muted'}`}>
          <Activity size={12} />
          {isPlaying ? 'PLAYING' : 'STOPPED'}
        </span>

        <span className={`ns-status-item ${audioState === 'running' && !isMuted ? 'is-cyan' : 'is-gold'}`}>
          <Volume2 size={12} />
          AUDIO: {isMuted ? 'MUTED' : audioState === 'running' ? 'ARMED' : 'LOCKED'}
        </span>

        <span className="ns-status-item is-cyan">
          <ShieldCheck size={12} />
          LIMITER: -1dB
        </span>

        {telemetry && (
          <span className="ns-status-item">
            {telemetry.bpm ? `${telemetry.bpm} BPM` : `${(telemetry.cpm * 4).toFixed(0)} BPM`} ·{' '}
            {telemetry.totalEventsPerCycle} ev/cyc
          </span>
        )}

        <span className="ns-status-item">
          <Cpu size={12} />
          SOUNDS: {samplePackStatus.loadedSoundCount}
        </span>

        {modelsReady ? (
          <span
            className="ns-status-item is-cyan"
            title={`NeuroSynth DiffSinger ready (${vocalHealth?.provider ?? 'local'})`}
          >
            <Mic size={12} />
            VOCALS: {vocalHealth ? (isGpuProvider ? 'GPU READY' : 'CPU READY') : 'GPU READY'}
          </span>
        ) : isDownloading ? (
          <span
            className="ns-status-item is-gold"
            title={vocalHealth?.download?.stage || 'Downloading NeuroSynth models...'}
          >
            <Download size={12} />
            VOCALS: DL {dlProgress}%
          </span>
        ) : vocalHealth ? (
          <button
            type="button"
            className="ns-status-item ns-status-action-btn is-gold"
            onClick={onDownloadVocalModels}
            title={
              dlState === 'error'
                ? `Download failed (${vocalHealth.download?.error ?? 'error'}) — click to retry (~275 MB)`
                : 'Click to download NeuroSynth DiffSinger + OpenVPI vocoder weights (~275 MB)'
            }
          >
            <Download size={12} />
            VOCALS: {dlState === 'error' ? 'RETRY MODELS' : 'GET MODELS'}
          </button>
        ) : (
          <span
            className="ns-status-item is-muted"
            title="Start vocal sidecar with: npm run vocals"
          >
            <Mic size={12} />
            VOCALS: OFFLINE
          </span>
        )}
      </div>

      <div className="ns-status-group">
        {lastNeuroAction && (
          <span className={`ns-status-item ${lastNeuroAction.success ? 'is-cyan' : 'is-gold'}`}>
            LAST: {lastNeuroAction.name}
          </span>
        )}
        <span className={`ns-status-item ${neuroStatus === 'connected' ? 'is-cyan' : 'is-magenta'}`}>
          <Radio size={12} />
          NEURO SDK: {sdkLabel}
        </span>
        <span className="ns-status-item is-muted">Ctrl+Enter Eval · Ctrl+. Stop</span>
      </div>
    </footer>
  );
}
