import { Files, Music2, Radio, PanelLeftClose, PanelLeftOpen, Sparkles } from 'lucide-react';
import type { ActionExecutedEvent, NeuroConnectionStatus, SdkTrafficEntry } from '../neuro/client';
import type { ForcePriority } from '../neuro/protocol';
import type { SamplePackStatus } from '../strudel/engine';
import type { LayerBlock } from '../strudel/layerManager';
import type { StarterPattern } from '../strudel/starterPatterns';
import type { MusicalTelemetry } from '../strudel/telemetry';
import { NeuroPanel } from './NeuroPanel';
import { SoundsDocsPanel } from './SoundsDocsPanel';

export type SidebarTab = 'explorer' | 'sounds' | 'neuro';

interface ActivitySidebarProps {
  activeTab: SidebarTab;
  isOpen: boolean;
  patterns: StarterPattern[];
  activePatternId: string;
  layers: LayerBlock[];
  telemetry: MusicalTelemetry | null;
  samplePackStatus: SamplePackStatus;
  neuroProps: {
    status: NeuroConnectionStatus;
    wsUrl: string;
    characterName: string | null;
    autoReconnect: boolean;
    traffic: SdkTrafficEntry[];
    lastAction: ActionExecutedEvent | null;
    registeredActions: string[];
    onConnect: (url: string) => void;
    onDisconnect: () => void;
    onToggleAutoReconnect: (enabled: boolean) => void;
    onSendContext: (message: string, silent: boolean) => void;
    onForceAction: (query: string, priority: ForcePriority, ephemeral: boolean) => void;
    onSimulateAction: (name: string, paramsJson: string) => void;
    onClearTraffic: () => void;
  };
  onSelectTab: (tab: SidebarTab) => void;
  onToggleOpen: () => void;
  onLoadPattern: (pattern: StarterPattern) => void;
  onToggleLayerMute: (layer: LayerBlock) => void;
  onToggleLayerSolo: (layer: LayerBlock) => void;
  onCopySnippet?: (snippet: string, label: string) => void;
}

export function ActivitySidebar({
  activeTab,
  isOpen,
  patterns,
  activePatternId,
  layers,
  telemetry,
  samplePackStatus,
  neuroProps,
  onSelectTab,
  onToggleOpen,
  onLoadPattern,
  onToggleLayerMute,
  onToggleLayerSolo,
  onCopySnippet,
}: ActivitySidebarProps) {
  const handleIconClick = (tab: SidebarTab) => {
    if (activeTab === tab && isOpen) {
      onToggleOpen();
    } else {
      onSelectTab(tab);
      if (!isOpen) onToggleOpen();
    }
  };

  return (
    <>
      <nav className="ns-activity-bar" aria-label="Studio Activity Bar">
        <button
          type="button"
          className={`ns-activity-btn ${isOpen && activeTab === 'explorer' ? 'is-active' : ''}`}
          onClick={() => handleIconClick('explorer')}
          title="Sketches & Layers"
        >
          <Files size={20} />
        </button>

        <button
          type="button"
          className={`ns-activity-btn ${isOpen && activeTab === 'sounds' ? 'is-active' : ''}`}
          onClick={() => handleIconClick('sounds')}
          title="Sounds & Docs"
        >
          <Music2 size={20} />
        </button>

        <button
          type="button"
          className={`ns-activity-btn ${isOpen && activeTab === 'neuro' ? 'is-active' : ''}`}
          onClick={() => handleIconClick('neuro')}
          title="Neuro SDK / Gary"
        >
          <Radio size={20} />
        </button>

        <div style={{ flex: 1 }} />

        <button
          type="button"
          className="ns-activity-btn"
          onClick={onToggleOpen}
          title={isOpen ? 'Collapse Sidebar' : 'Expand Sidebar'}
        >
          {isOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
        </button>
      </nav>

      {isOpen && (
        <aside className="ns-sidebar">
          <div className="ns-sidebar-header">
            <span>
              {activeTab === 'explorer' && 'Explorer'}
              {activeTab === 'sounds' && 'Sounds & Docs'}
              {activeTab === 'neuro' && 'Neuro SDK'}
            </span>
            <Sparkles size={13} color="#ff2e97" />
          </div>

          {activeTab === 'explorer' && (
            <>
              <div className="ns-sidebar-section">
                <p className="ns-sidebar-label">Layers ({layers.length})</p>
                {layers.length === 0 ? (
                  <div className="ns-file-meta" style={{ paddingLeft: 4 }}>
                    No $: layers detected.
                  </div>
                ) : (
                  <div className="ns-layer-list">
                    {layers.map((layer) => {
                      const layerTel = telemetry?.layers.find((t) => t.name === layer.name);
                      const effectiveState = layerTel?.state ?? layer.state;
                      return (
                        <div
                          key={`${layer.name}-${layer.startLine}`}
                          className={`ns-layer-card is-${effectiveState}`}
                        >
                          <div className="ns-layer-top">
                            <span className="ns-layer-name">{layer.name}</span>
                            <div className="ns-layer-controls">
                              <button
                                type="button"
                                className={`ns-ms-btn ${layer.state === 'muted' ? 'is-mute-on' : ''}`}
                                onClick={() => onToggleLayerMute(layer)}
                                title={layer.state === 'muted' ? 'Unmute layer' : 'Mute layer ($_:)'}
                              >
                                M
                              </button>
                              <button
                                type="button"
                                className={`ns-ms-btn ${layer.state === 'solo' ? 'is-solo-on' : ''}`}
                                onClick={() => onToggleLayerSolo(layer)}
                                title={layer.state === 'solo' ? 'Unsolo layer' : 'Solo layer (S$:)'}
                              >
                                S
                              </button>
                            </div>
                          </div>
                          <div className="ns-layer-meta">
                            <span>L{layer.startLine}</span>
                            {layerTel && <span>{layerTel.eventsPerCycle} ev/cyc</span>}
                            {layerTel?.pitchRange && (
                              <span>
                                {layerTel.pitchRange.minNote}–{layerTel.pitchRange.maxNote}
                              </span>
                            )}
                            {layerTel?.sounds.slice(0, 2).map((snd) => (
                              <span key={snd} className="ns-layer-tag">
                                {snd}
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="ns-sidebar-section">
                <p className="ns-sidebar-label">Starter Sketches</p>
                <div className="ns-file-list">
                  {patterns.map((pattern) => (
                    <button
                      key={pattern.id}
                      type="button"
                      className={`ns-file-item ${pattern.id === activePatternId ? 'is-selected' : ''}`}
                      onClick={() => onLoadPattern(pattern)}
                    >
                      <div className="ns-file-row">
                        <span className="ns-file-name">{pattern.filename}</span>
                        <span className="ns-bpm-tag">{pattern.bpm}</span>
                      </div>
                      <span className="ns-file-meta">
                        {pattern.genre} · {pattern.title}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ns-sidebar-section">
                <p className="ns-sidebar-label">Audio Engines &amp; Packs</p>
                <div className="ns-pack-list">
                  <div className="ns-pack-row">
                    <span>Web Audio Synths</span>
                    <span className={`ns-pack-status ${samplePackStatus.synths ? 'is-ready' : 'is-loading'}`}>
                      {samplePackStatus.synths ? 'ready' : 'loading'}
                    </span>
                  </div>
                  <div className="ns-pack-row">
                    <span>GM Soundfonts</span>
                    <span className={`ns-pack-status is-${samplePackStatus.soundfonts}`}>
                      {samplePackStatus.soundfonts}
                    </span>
                  </div>
                  <div className="ns-pack-row">
                    <span>Dirt Samples</span>
                    <span className={`ns-pack-status is-${samplePackStatus.dirtSamples}`}>
                      {samplePackStatus.dirtSamples}
                    </span>
                  </div>
                  <div className="ns-pack-row">
                    <span>Drum Machines</span>
                    <span className={`ns-pack-status is-${samplePackStatus.drumMachines}`}>
                      {samplePackStatus.drumMachines}
                    </span>
                  </div>
                </div>
              </div>
            </>
          )}

          {activeTab === 'sounds' && (
            <SoundsDocsPanel
              loadedSoundCount={samplePackStatus.loadedSoundCount}
              onCopySnippet={onCopySnippet}
            />
          )}

          {activeTab === 'neuro' && <NeuroPanel {...neuroProps} />}
        </aside>
      )}
    </>
  );
}
