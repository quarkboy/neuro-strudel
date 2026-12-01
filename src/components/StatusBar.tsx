import { Activity, Cpu, Mic, Radio, ShieldCheck, Volume2 } from 'lucide-react';
import type { ActionExecutedEvent, NeuroConnectionStatus } from '../neuro/client';
import type { SamplePackStatus } from '../strudel/engine';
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
}: StatusBarProps) {
  const sdkLabel =
    neuroStatus === 'connected'
      ? characterName
        ? `CONNECTED (${characterName})`
        : 'CONNECTED'
      : neuroStatus.toUpperCase();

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

        <span
          className={`ns-status-item ${vocalsReady ? 'is-cyan' : 'is-muted'}`}
          title={vocalsReady ? 'NeuroSynth DiffSinger GPU sidecar online' : 'Start vocal sidecar with: npm run vocals'}
        >
          <Mic size={12} />
          VOCALS: {vocalsReady ? 'GPU READY' : 'OFFLINE'}
        </span>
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
