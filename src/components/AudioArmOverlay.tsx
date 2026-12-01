import { Disc3, Volume2 } from 'lucide-react';

interface AudioArmOverlayProps {
  onArm: () => void;
  onDismiss: () => void;
}

export function AudioArmOverlay({ onArm, onDismiss }: AudioArmOverlayProps) {
  return (
    <div className="ns-arm-overlay" role="dialog" aria-modal="true" aria-label="Arm Studio Audio">
      <div className="ns-arm-card">
        <div style={{ display: 'inline-flex', padding: 12, borderRadius: 999, background: 'rgba(0, 245, 212, 0.12)' }}>
          <Disc3 size={34} color="#00f5d4" />
        </div>
        <h1 className="ns-arm-title">Arm Studio Audio</h1>
        <p className="ns-arm-subtitle">
          Browsers suspend Web Audio until you interact. Click below to unlock Strudel synthesis, engage the{' '}
          <strong>-1 dB master limiter</strong>, and get ready to jam.
        </p>

        <div className="ns-arm-actions">
          <button type="button" className="ns-arm-primary" onClick={onArm}>
            <Volume2 size={18} />
            Click to Arm Studio Audio
          </button>
          <button type="button" className="ns-arm-secondary" onClick={onDismiss}>
            Browse workspace without arming audio yet
          </button>
        </div>
      </div>
    </div>
  );
}
