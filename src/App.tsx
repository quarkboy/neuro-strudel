import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Maximize2, Sparkles } from 'lucide-react';
import { soundMap } from '@strudel/webaudio';
import { audioSafetyChain } from './audio/safetyChain';
import { ActivitySidebar, type SidebarTab } from './components/ActivitySidebar';
import { AudioArmOverlay } from './components/AudioArmOverlay';
import { EditorPane } from './components/EditorPane';
import { OutputPanel, type OutputTab } from './components/OutputPanel';
import { StageOverlay, type ActionToast } from './components/StageOverlay';
import { StatusBar } from './components/StatusBar';
import { TitleBar } from './components/TitleBar';
import { VisualizerCanvas } from './components/VisualizerCanvas';
import {
  buildInitialNeuroContext,
  buildStudioStateText,
  createStudioActions,
  type VisualAccentColor,
  type VisualConfig,
  type VisualPreset,
} from './neuro/actions';
import {
  NeuroSdkClient,
  resolveDefaultWsUrl,
  type ActionExecutedEvent,
  type NeuroConnectionStatus,
  type SdkTrafficEntry,
} from './neuro/client';
import { StudioPresetStore } from './neuro/presets';
import type { ForcePriority } from './neuro/protocol';
import type { EvaluationDiagnostic } from './strudel/diagnostics';
import {
  StrudelStudioEngine,
  type EngineStateSnapshot,
  type HistoryStateSnapshot,
  type LogLevel,
  type SamplePackStatus,
  type StudioLogEntry,
} from './strudel/engine';
import type { LayerBlock } from './strudel/layerManager';
import {
  checkNeuroSynthHealth,
  renderVocalPhrase,
  triggerModelDownload,
  type NeuroSynthHealth,
} from './strudel/neuroSynthClient';
import { STARTER_PATTERNS, type StarterPattern } from './strudel/starterPatterns';
import type { MusicalTelemetry } from './strudel/telemetry';

const PRESET_ORDER: VisualPreset[] = ['cyber', 'orbital', 'ribbon', 'minimal'];
const ACCENT_CHIPS: Array<{ id: VisualAccentColor; label: string; hex: string }> = [
  { id: 'magenta', label: 'Magenta', hex: '#ff2e97' },
  { id: 'cyan', label: 'Cyan', hex: '#00f5d4' },
  { id: 'gold', label: 'Gold', hex: '#ffb703' },
  { id: 'violet', label: 'Violet', hex: '#a855f7' },
];

function parseInitialStageOptions(): {
  stageMode: boolean;
  codeVisible: boolean;
  hudVisible: boolean;
  preset: VisualPreset;
  accentColor: VisualAccentColor;
} {
  if (typeof window === 'undefined') {
    return {
      stageMode: false,
      codeVisible: true,
      hudVisible: true,
      preset: 'cyber',
      accentColor: 'magenta',
    };
  }
  const q = new URLSearchParams(window.location.search);
  const stageFlag = q.get('stage');
  const codeFlag = q.get('code');
  const hudFlag = q.get('hud');
  const rawPreset = q.get('preset');
  const rawAccent = q.get('accent');

  const preset: VisualPreset = PRESET_ORDER.includes(rawPreset as VisualPreset)
    ? (rawPreset as VisualPreset)
    : 'cyber';
  const accentColor: VisualAccentColor = ACCENT_CHIPS.some((a) => a.id === rawAccent)
    ? (rawAccent as VisualAccentColor)
    : 'magenta';

  return {
    stageMode: stageFlag === '1' || stageFlag === 'true',
    codeVisible: codeFlag !== '0' && codeFlag !== 'false',
    hudVisible: hudFlag !== '0' && hudFlag !== 'false',
    preset,
    accentColor,
  };
}

function formatClockTime(): string {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}

export function App() {
  const [initialStage] = useState(parseInitialStageOptions);

  const editorHostRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<StrudelStudioEngine | null>(null);
  const neuroClientRef = useRef<NeuroSdkClient | null>(null);
  const presetStoreRef = useRef<StudioPresetStore>(new StudioPresetStore());
  const nextLogIdRef = useRef(1);
  const nextToastIdRef = useRef(1);
  const toastTimersRef = useRef<Set<number>>(new Set());

  const [activePattern, setActivePattern] = useState<StarterPattern>(STARTER_PATTERNS[0]);
  const [visuals, setVisualsState] = useState<VisualConfig>(() => ({
    title: STARTER_PATTERNS[0].title,
    preset: initialStage.preset,
    accentColor: initialStage.accentColor,
  }));
  const visualsRef = useRef<VisualConfig>(visuals);
  visualsRef.current = visuals;

  const [stageMode, setStageMode] = useState(initialStage.stageMode);
  const [stageCodeVisible, setStageCodeVisible] = useState(initialStage.codeVisible);
  const [stageHudVisible, setStageHudVisible] = useState(initialStage.hudVisible);
  const [visualizerDeckOpen, setVisualizerDeckOpen] = useState(true);
  const [impulseNonce, setImpulseNonce] = useState(0);
  const [actionToasts, setActionToasts] = useState<ActionToast[]>([]);

  const [engineState, setEngineState] = useState<EngineStateSnapshot>({
    started: false,
    pending: false,
    isDirty: false,
    code: STARTER_PATTERNS[0].code,
    activeCode: STARTER_PATTERNS[0].code,
    error: undefined,
  });
  const [samplePackStatus, setSamplePackStatus] = useState<SamplePackStatus>({
    synths: false,
    soundfonts: 'loading',
    dirtSamples: 'loading',
    drumMachines: 'loading',
    loadedSoundCount: 0,
  });

  const [layers, setLayers] = useState<LayerBlock[]>([]);
  const [telemetry, setTelemetry] = useState<MusicalTelemetry | null>(null);
  const [diagnostic, setDiagnostic] = useState<EvaluationDiagnostic | null>(null);
  const [historyState, setHistoryState] = useState<HistoryStateSnapshot>({
    canUndo: false,
    canRedo: false,
    undoLabel: null,
    redoLabel: null,
  });

  const [logs, setLogs] = useState<StudioLogEntry[]>([]);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('explorer');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [outputTab, setOutputTab] = useState<OutputTab>('output');
  const [outputCollapsed, setOutputCollapsed] = useState(false);

  const [audioState, setAudioState] = useState<AudioContextState>(() => audioSafetyChain.getContextState());
  const [overlayDismissed, setOverlayDismissed] = useState(false);
  const [volume, setVolume] = useState(() => audioSafetyChain.getMasterVolume());
  const [isMuted, setIsMuted] = useState(() => audioSafetyChain.isMuted());

  const [neuroStatus, setNeuroStatus] = useState<NeuroConnectionStatus>('disconnected');
  const [wsUrl, setWsUrl] = useState<string>(() => resolveDefaultWsUrl());
  const [autoReconnect, setAutoReconnect] = useState(true);
  const [characterName, setCharacterName] = useState<string | null>(null);
  const [traffic, setTraffic] = useState<SdkTrafficEntry[]>([]);
  const [lastNeuroAction, setLastNeuroAction] = useState<ActionExecutedEvent | null>(null);
  const [registeredActionNames, setRegisteredActionNames] = useState<string[]>([]);
  const [vocalHealth, setVocalHealth] = useState<NeuroSynthHealth | null>(null);
  const vocalsReady = Boolean(vocalHealth && (vocalHealth.models_ready ?? vocalHealth.status === 'ok'));

  const appendLog = useCallback((level: LogLevel, source: string, message: string) => {
    const entry: StudioLogEntry = {
      id: nextLogIdRef.current++,
      timestamp: formatClockTime(),
      level,
      source,
      message,
    };
    setLogs((prev) => [...prev.slice(-199), entry]);
  }, []);

  useEffect(() => {
    const host = editorHostRef.current;
    if (!host) return;

    const engine = new StrudelStudioEngine();
    engineRef.current = engine;

    engine.mount(host, STARTER_PATTERNS[0].code, {
      onStateChange: (snapshot) => {
        setEngineState(snapshot);
        setAudioState(audioSafetyChain.getContextState());
        if (snapshot.error) {
          setOutputTab('problems');
          setOutputCollapsed(false);
        }
      },
      onLog: appendLog,
      onSamplePackStatusChange: setSamplePackStatus,
      onTelemetryChange: setTelemetry,
      onDiagnosticChange: (nextDiag) => {
        setDiagnostic(nextDiag);
        if (nextDiag) {
          setOutputTab('problems');
          setOutputCollapsed(false);
        }
      },
      onLayersChange: setLayers,
      onHistoryChange: setHistoryState,
    });

    const client = new NeuroSdkClient({
      gameName: 'Strudel Studio',
      wsUrl,
      autoReconnect: true,
      onStatusChange: (status, detail) => {
        setNeuroStatus(status);
        if (detail && status === 'error') {
          appendLog('error', 'neuro-sdk', detail);
        }
      },
      onCharacterChange: setCharacterName,
      onTraffic: (entry) => {
        setTraffic((prev) => [...prev.slice(-149), entry]);
      },
      onActionExecuted: (ev) => {
        setLastNeuroAction(ev);
        setImpulseNonce((n) => n + 1);
        const toastId = nextToastIdRef.current++;
        const firstLine = ev.message.split('\n')[0];
        setActionToasts((prev) => [
          ...prev.slice(-2),
          {
            id: toastId,
            name: ev.name,
            summary: firstLine.length > 96 ? `${firstLine.slice(0, 93)}...` : firstLine,
            success: ev.success,
            source: ev.source,
            createdAt: Date.now(),
          },
        ]);
        const timer = window.setTimeout(() => {
          toastTimersRef.current.delete(timer);
          setActionToasts((prev) => prev.filter((t) => t.id !== toastId));
        }, 5500);
        toastTimersRef.current.add(timer);
        appendLog(
          ev.success ? 'success' : 'warning',
          ev.source === 'neuro' ? 'neuro' : 'mock',
          `${ev.name}: ${firstLine}`,
        );
      },
      onConnected: () => {
        const snap = engine.getStudioSnapshot();
        client.sendContext(buildInitialNeuroContext(snap, visualsRef.current), true);
        appendLog('success', 'neuro-sdk', `Connected to Neuro SDK at ${client.getWsUrl()}.`);
      },
      onShutdown: (kind) => {
        void engine.stop();
        appendLog('warning', 'neuro-sdk', `Received ${kind} shutdown from Neuro backend; playback stopped.`);
      },
    });

    const actions = createStudioActions({
      engine,
      presets: presetStoreRef.current,
      getVisuals: () => visualsRef.current,
      setVisuals: (update) => {
        const next: VisualConfig = { ...visualsRef.current, ...update };
        visualsRef.current = next;
        setVisualsState(next);
        return next;
      },
      getAudioState: () => audioSafetyChain.getContextState(),
      getKnownSounds: () => {
        try {
          return soundMap.get() ?? {};
        } catch {
          return {};
        }
      },
      renderVocalPhrase: async (req) => {
        const res = await renderVocalPhrase(req);
        void checkNeuroSynthHealth(2000).then((h) => {
          if (h) setVocalHealth(h);
        });
        appendLog(
          'success',
          'neurosynth',
          `Rendered vocal "${res.sampleName}" (${res.cycles} cyc @ ${res.bpm} BPM, ${res.renderMs}ms${res.cached ? ', cached' : ''}).`,
        );
        return res;
      },
    });

    client.registerActions(actions);
    setRegisteredActionNames(client.getRegisteredActionNames());
    neuroClientRef.current = client;

    // Auto-connect immediately if ?ws= is passed in the URL (e.g. OBS / Gary launch scripts)
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('ws')) {
      client.connect();
    }

    let cancelled = false;
    let healthTimer = 0;
    const pollVocalsHealth = async () => {
      const health = await checkNeuroSynthHealth(2000);
      if (cancelled) return;
      setVocalHealth(health);
      const dlState = health?.download?.state;
      const nextDelay = dlState === 'downloading' || dlState === 'extracting' ? 1500 : 15000;
      healthTimer = window.setTimeout(() => {
        void pollVocalsHealth();
      }, nextDelay);
    };
    void pollVocalsHealth();

    return () => {
      cancelled = true;
      window.clearTimeout(healthTimer);
      for (const t of toastTimersRef.current) {
        window.clearTimeout(t);
      }
      toastTimersRef.current.clear();
      client.disconnect();
      if (neuroClientRef.current === client) {
        neuroClientRef.current = null;
      }
      engine.destroy();
      if (engineRef.current === engine) {
        engineRef.current = null;
      }
    };
    // Mount once per lifecycle; wsUrl changes are handled via connect(nextUrl)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appendLog]);

  const handleArmAudio = useCallback(async () => {
    try {
      const state = await audioSafetyChain.armAudio();
      setAudioState(state);
      setOverlayDismissed(true);
      appendLog('success', 'audio', `AudioContext ${state}; -1 dB master limiter armed.`);
    } catch (err) {
      appendLog('error', 'audio', `Failed to arm audio: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [appendLog]);

  const handleEvaluate = useCallback(async () => {
    try {
      await engineRef.current?.evaluate();
      setAudioState(audioSafetyChain.getContextState());
      setOverlayDismissed(true);
    } catch (err) {
      appendLog('error', 'eval', err instanceof Error ? err.message : String(err));
    }
  }, [appendLog]);

  const handleStop = useCallback(async () => {
    await engineRef.current?.stop();
  }, []);

  const handlePanicMute = useCallback(() => {
    audioSafetyChain.panicMute(() => {
      void engineRef.current?.stop();
    });
    setIsMuted(true);
    appendLog('warning', 'safety', 'PANIC MUTE triggered — master gain zeroed and playback stopped.');
  }, [appendLog]);

  const handleVolumeChange = useCallback((nextVol: number) => {
    const applied = audioSafetyChain.setMasterVolume(nextVol);
    setVolume(applied);
    setIsMuted(audioSafetyChain.isMuted());
  }, []);

  const handleToggleMute = useCallback(() => {
    const nextMuted = audioSafetyChain.setMuted(!audioSafetyChain.isMuted());
    setIsMuted(nextMuted);
    setVolume(audioSafetyChain.getMasterVolume());
  }, []);

  const handleLoadPattern = useCallback(
    (pattern: StarterPattern) => {
      setActivePattern(pattern);
      setVisualsState((prev) => {
        const next = { ...prev, title: pattern.title };
        visualsRef.current = next;
        return next;
      });
      engineRef.current?.loadSketch(pattern.code, pattern.title);
      appendLog('info', 'explorer', `Loaded sketch "${pattern.title}" (${pattern.bpm} BPM).`);
      if (engineState.started) {
        void engineRef.current?.evaluate();
      }
    },
    [appendLog, engineState.started],
  );

  const handleToggleLayerMute = useCallback((layer: LayerBlock) => {
    const nextState = layer.state === 'muted' ? 'active' : 'muted';
    void engineRef.current?.setLayerState(layer.name, nextState);
  }, []);

  const handleToggleLayerSolo = useCallback((layer: LayerBlock) => {
    const nextState = layer.state === 'solo' ? 'active' : 'solo';
    void engineRef.current?.setLayerState(layer.name, nextState);
  }, []);

  const handleUndo = useCallback(() => {
    void engineRef.current?.undo();
  }, []);

  const handleRedo = useCallback(() => {
    void engineRef.current?.redo();
  }, []);

  const handleNeuroConnect = useCallback((nextUrl: string) => {
    setWsUrl(nextUrl);
    neuroClientRef.current?.connect(nextUrl);
  }, []);

  const handleNeuroDisconnect = useCallback(() => {
    neuroClientRef.current?.disconnect();
  }, []);

  const handleToggleAutoReconnect = useCallback((enabled: boolean) => {
    setAutoReconnect(enabled);
    neuroClientRef.current?.setAutoReconnect(enabled);
  }, []);

  const handleSendContext = useCallback((message: string, silent: boolean) => {
    neuroClientRef.current?.sendContext(message, silent);
  }, []);

  const handleForceAction = useCallback(
    (query: string, priority: ForcePriority, ephemeral: boolean) => {
      const engine = engineRef.current;
      const client = neuroClientRef.current;
      if (!engine || !client) return;
      const snap = engine.getStudioSnapshot();
      const stateText = buildStudioStateText(snap, visualsRef.current, audioSafetyChain.getContextState());
      client.forceActions({
        state: stateText,
        query,
        priority,
        ephemeralContext: ephemeral,
      });
    },
    [],
  );

  const handleSimulateAction = useCallback(
    (name: string, paramsJson: string) => {
      let parsed: Record<string, unknown> = {};
      if (paramsJson.trim()) {
        try {
          parsed = JSON.parse(paramsJson) as Record<string, unknown>;
        } catch (err) {
          appendLog(
            'error',
            'mock',
            `Invalid JSON params for "${name}": ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
      }
      void neuroClientRef.current?.simulateAction(name, parsed);
    },
    [appendLog],
  );

  const handleUpdateVisuals = useCallback((update: Partial<VisualConfig>) => {
    setVisualsState((prev) => {
      const next = { ...prev, ...update };
      visualsRef.current = next;
      return next;
    });
  }, []);

  const handleCyclePreset = useCallback(() => {
    setVisualsState((prev) => {
      const idx = PRESET_ORDER.indexOf(prev.preset);
      const nextPreset = PRESET_ORDER[(idx + 1) % PRESET_ORDER.length];
      const next = { ...prev, preset: nextPreset };
      visualsRef.current = next;
      return next;
    });
  }, []);

  const handleToggleStageMode = useCallback(() => {
    setStageMode((s) => !s);
  }, []);

  const handleDownloadVocalModels = useCallback(() => {
    appendLog('info', 'neurosynth', 'Starting NeuroSynth + PC-NSF-HiFiGAN model download (~275 MB)...');
    void triggerModelDownload().then(async (dl) => {
      if (!dl) {
        appendLog('error', 'neurosynth', 'Failed to trigger vocal model download.');
        return;
      }
      const nextHealth = await checkNeuroSynthHealth(2000);
      if (nextHealth) {
        setVocalHealth(nextHealth);
      }
    });
  }, [appendLog]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        setStageMode((s) => !s);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const showArmOverlay = audioState !== 'running' && !overlayDismissed;
  const displayBpm = telemetry?.bpm ?? activePattern.bpm;

  const workbenchClasses = [
    'ns-workbench',
    `accent-${visuals.accentColor}`,
    engineState.started ? 'is-playing' : '',
    stageMode ? 'is-stage-mode' : '',
    stageMode && !stageCodeVisible ? 'is-stage-code-hidden' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={workbenchClasses}>
      <TitleBar
        sketchTitle={visuals.title}
        sketchBpm={displayBpm}
        isPlaying={engineState.started}
        volume={volume}
        isMuted={isMuted}
        visualPreset={visuals.preset}
        stageMode={stageMode}
        onPlay={handleEvaluate}
        onStop={handleStop}
        onPanicMute={handlePanicMute}
        onVolumeChange={handleVolumeChange}
        onToggleMute={handleToggleMute}
        onCyclePreset={handleCyclePreset}
        onToggleStageMode={handleToggleStageMode}
      />

      <div className="ns-body">
        <ActivitySidebar
          activeTab={sidebarTab}
          isOpen={sidebarOpen}
          patterns={STARTER_PATTERNS}
          activePatternId={activePattern.id}
          layers={layers}
          telemetry={telemetry}
          samplePackStatus={samplePackStatus}
          neuroProps={{
            status: neuroStatus,
            wsUrl,
            characterName,
            autoReconnect,
            traffic,
            lastAction: lastNeuroAction,
            registeredActions: registeredActionNames,
            onConnect: handleNeuroConnect,
            onDisconnect: handleNeuroDisconnect,
            onToggleAutoReconnect: handleToggleAutoReconnect,
            onSendContext: handleSendContext,
            onForceAction: handleForceAction,
            onSimulateAction: handleSimulateAction,
            onClearTraffic: () => setTraffic([]),
          }}
          onSelectTab={setSidebarTab}
          onToggleOpen={() => setSidebarOpen((open) => !open)}
          onLoadPattern={handleLoadPattern}
          onToggleLayerMute={handleToggleLayerMute}
          onToggleLayerSolo={handleToggleLayerSolo}
          onCopySnippet={(_snippet, label) => appendLog('info', 'docs', `Copied snippet for "${label}".`)}
        />

        <main className="ns-main-column">
          <div
            className={`ns-visualizer-shell ${!stageMode && !visualizerDeckOpen ? 'is-collapsed' : ''}`}
          >
            <VisualizerCanvas
              preset={visuals.preset}
              accentColor={visuals.accentColor}
              isPlaying={engineState.started}
              bpm={displayBpm}
              layers={layers}
              telemetry={telemetry}
              impulseNonce={impulseNonce}
              collapsed={!stageMode && !visualizerDeckOpen}
            />

            {!stageMode && (
              <div className="ns-viz-deck-bar">
                <div className="ns-viz-deck-left">
                  <span className="ns-viz-deck-badge">
                    <Sparkles size={11} />
                    STAGE FX
                  </span>
                  <div className="ns-viz-pills">
                    {PRESET_ORDER.map((p) => (
                      <button
                        key={p}
                        type="button"
                        className={`ns-viz-pill ${visuals.preset === p ? 'is-active' : ''}`}
                        onClick={() => handleUpdateVisuals({ preset: p })}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <div className="ns-viz-accents">
                    {ACCENT_CHIPS.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        className={`ns-accent-dot-btn ${visuals.accentColor === a.id ? 'is-active' : ''}`}
                        style={{ '--dot-color': a.hex } as React.CSSProperties}
                        onClick={() => handleUpdateVisuals({ accentColor: a.id })}
                        title={`Accent: ${a.label}`}
                        aria-label={`Accent ${a.label}`}
                      />
                    ))}
                  </div>
                </div>

                <div className="ns-viz-deck-right">
                  <button
                    type="button"
                    className="ns-viz-pill"
                    onClick={handleToggleStageMode}
                    title="Enter Fullscreen OBS Stage Mode (Ctrl+Shift+V)"
                  >
                    <Maximize2 size={11} />
                    OBS Stage
                  </button>
                  <button
                    type="button"
                    className="ns-viz-pill"
                    onClick={() => setVisualizerDeckOpen((open) => !open)}
                    title={visualizerDeckOpen ? 'Collapse Visualizer' : 'Expand Visualizer'}
                  >
                    {visualizerDeckOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                  </button>
                </div>
              </div>
            )}

            <StageOverlay
              stageMode={stageMode}
              hudVisible={stageHudVisible}
              codeVisible={stageCodeVisible}
              visuals={visuals}
              bpm={displayBpm}
              isPlaying={engineState.started}
              vocalsReady={vocalsReady}
              neuroStatus={neuroStatus}
              characterName={characterName}
              layers={layers}
              telemetry={telemetry}
              toasts={actionToasts}
              onUpdateVisuals={handleUpdateVisuals}
              onToggleCodeVisible={() => setStageCodeVisible((v) => !v)}
              onToggleHudVisible={() => setStageHudVisible((v) => !v)}
              onExitStage={() => setStageMode(false)}
              onPlay={handleEvaluate}
              onStop={handleStop}
              onPanicMute={handlePanicMute}
              onToggleLayerMute={handleToggleLayerMute}
              onToggleLayerSolo={handleToggleLayerSolo}
            />
          </div>

          <EditorPane
            editorHostRef={editorHostRef}
            filename={activePattern.filename}
            isDirty={engineState.isDirty}
            isPlaying={engineState.started}
            history={historyState}
            onEvaluate={handleEvaluate}
            onStop={handleStop}
            onUndo={handleUndo}
            onRedo={handleRedo}
          />

          <OutputPanel
            logs={logs}
            activeError={engineState.error}
            diagnostic={diagnostic}
            warnings={telemetry?.warnings ?? []}
            activeTab={outputTab}
            isCollapsed={outputCollapsed}
            onTabChange={setOutputTab}
            onToggleCollapse={() => setOutputCollapsed((c) => !c)}
            onClearLogs={() => setLogs([])}
          />
        </main>
      </div>

      <StatusBar
        isPlaying={engineState.started}
        audioState={audioState}
        isMuted={isMuted}
        samplePackStatus={samplePackStatus}
        telemetry={telemetry}
        neuroStatus={neuroStatus}
        characterName={characterName}
        lastNeuroAction={lastNeuroAction}
        vocalsReady={vocalsReady}
        vocalHealth={vocalHealth}
        onDownloadVocalModels={handleDownloadVocalModels}
      />

      {showArmOverlay && (
        <AudioArmOverlay onArm={handleArmAudio} onDismiss={() => setOverlayDismissed(true)} />
      )}
    </div>
  );
}

export default App;
