import { useState } from 'react';
import { Play, Plug, PlugZap, Send, Trash2, Zap } from 'lucide-react';
import type { ActionExecutedEvent, NeuroConnectionStatus, SdkTrafficEntry } from '../neuro/client';
import type { ForcePriority } from '../neuro/protocol';

interface NeuroPanelProps {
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
}

const QUICK_PROMPTS: Array<{ label: string; prompt: string }> = [
  {
    label: 'New Funk Jam',
    prompt: 'Create a fresh 115 BPM cyber-funk groove from scratch using upsert_layer for drums, bass, and chords, and name the track!',
  },
  {
    label: 'Add Bass',
    prompt: 'Add or upgrade the bass layer so it locks tightly with the current drum groove.',
  },
  {
    label: 'Make a Drop',
    prompt: 'Build energy or drop into a punchy chorus variation by updating layers and tempo/effects.',
  },
  {
    label: 'Fix Error',
    prompt: 'Inspect get_studio_state and fix any active syntax or sound error in the current code.',
  },
];

const DEFAULT_TEST_PARAMS: Record<string, string> = {
  get_studio_state: '{}',
  list_sounds: '{"query":"909"}',
  lookup_docs: '{"query":"sidechain"}',
  set_tempo: '{"bpm":124}',
  set_visuals: '{"title":"Neuro Late Night Funk","preset":"cyber","accent_color":"magenta"}',
  undo: '{}',
  transport: '{"action":"play"}',
  manage_preset: '{"action":"list"}',
  upsert_layer: '{"name":"perc","code":"s(\\"cp(3,8)\\").room(0.3)","comment":"syncopated claps"}',
  set_layer_state: '{"name":"perc","state":"muted"}',
  edit_code: '{"mode":"patch","search":"112","replace":"116"}',
};

export function NeuroPanel({
  status,
  wsUrl,
  characterName,
  autoReconnect,
  traffic,
  lastAction,
  registeredActions,
  onConnect,
  onDisconnect,
  onToggleAutoReconnect,
  onSendContext,
  onForceAction,
  onSimulateAction,
  onClearTraffic,
}: NeuroPanelProps) {
  const [urlInput, setUrlInput] = useState(wsUrl);
  const [promptText, setPromptText] = useState(
    'Chat wants a funky 118 BPM synth bassline and crisp drums — build it layer by layer!',
  );
  const [priority, setPriority] = useState<ForcePriority>('low');
  const [silentContext, setSilentContext] = useState(true);
  const [ephemeralContext, setEphemeralContext] = useState(true);

  const [testAction, setTestAction] = useState<string>(registeredActions[0] ?? 'get_studio_state');
  const [testParams, setTestParams] = useState<string>(
    DEFAULT_TEST_PARAMS[registeredActions[0] ?? 'get_studio_state'] ?? '{}',
  );

  const isConnected = status === 'connected';
  const isConnecting = status === 'connecting';

  const handleSelectTestAction = (name: string) => {
    setTestAction(name);
    setTestParams(DEFAULT_TEST_PARAMS[name] ?? '{}');
  };

  return (
    <div className="ns-neuro-panel">
      <div className="ns-sidebar-section">
        <div className="ns-neuro-status-row">
          <span className={`ns-neuro-pill is-${status}`}>{status.toUpperCase()}</span>
          {characterName && <span className="ns-neuro-char">{characterName}</span>}
        </div>

        <label className="ns-sidebar-label" htmlFor="ns-ws-url" style={{ display: 'block', marginTop: 8 }}>
          WebSocket URL (Gary / Neuro)
        </label>
        <input
          id="ns-ws-url"
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="ws://localhost:8000"
          className="ns-neuro-input"
        />

        <div className="ns-neuro-btn-row" style={{ marginTop: 8 }}>
          {isConnected || isConnecting ? (
            <button type="button" className="ns-btn ns-btn-stop" style={{ flex: 1 }} onClick={onDisconnect}>
              <PlugZap size={13} />
              Disconnect
            </button>
          ) : (
            <button
              type="button"
              className="ns-btn ns-btn-play"
              style={{ flex: 1 }}
              onClick={() => onConnect(urlInput)}
            >
              <Plug size={13} />
              Connect
            </button>
          )}
        </div>

        <label className="ns-neuro-check">
          <input
            type="checkbox"
            checked={autoReconnect}
            onChange={(e) => onToggleAutoReconnect(e.target.checked)}
          />
          <span>Auto-reconnect on drop</span>
        </label>
      </div>

      <div className="ns-sidebar-section">
        <p className="ns-sidebar-label">Producer Prompt / Force</p>
        <div className="ns-sd-pills" style={{ marginBottom: 6 }}>
          {QUICK_PROMPTS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              className="ns-sd-pill"
              onClick={() => setPromptText(chip.prompt)}
            >
              {chip.label}
            </button>
          ))}
        </div>

        <textarea
          rows={3}
          value={promptText}
          onChange={(e) => setPromptText(e.target.value)}
          placeholder="Direct Neuro or paste chat requests..."
          className="ns-neuro-textarea"
        />

        <div className="ns-neuro-options">
          <select
            value={priority}
            onChange={(e) => setPriority(e.target.value as ForcePriority)}
            className="ns-neuro-select"
            aria-label="Force priority"
          >
            <option value="low">priority: low</option>
            <option value="medium">priority: medium</option>
            <option value="high">priority: high</option>
            <option value="critical">priority: critical</option>
          </select>

          <label className="ns-neuro-check" style={{ marginTop: 0 }}>
            <input
              type="checkbox"
              checked={ephemeralContext}
              onChange={(e) => setEphemeralContext(e.target.checked)}
            />
            <span>ephemeral</span>
          </label>

          <label className="ns-neuro-check" style={{ marginTop: 0 }}>
            <input
              type="checkbox"
              checked={silentContext}
              onChange={(e) => setSilentContext(e.target.checked)}
            />
            <span>silent ctx</span>
          </label>
        </div>

        <div className="ns-neuro-btn-row" style={{ marginTop: 8 }}>
          <button
            type="button"
            className="ns-btn"
            disabled={!isConnected || !promptText.trim()}
            onClick={() => onSendContext(promptText.trim(), silentContext)}
            style={{ flex: 1 }}
            title="Send context update without forcing an immediate action"
          >
            <Send size={12} />
            Context
          </button>
          <button
            type="button"
            className="ns-btn ns-btn-play"
            disabled={!isConnected || !promptText.trim()}
            onClick={() => onForceAction(promptText.trim(), priority, ephemeralContext)}
            style={{ flex: 1 }}
            title="Force Neuro to choose a studio action with live state"
          >
            <Zap size={12} />
            Force
          </button>
        </div>
      </div>

      <div className="ns-sidebar-section">
        <p className="ns-sidebar-label">Local Action Tester ({registeredActions.length})</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <select
            value={testAction}
            onChange={(e) => handleSelectTestAction(e.target.value)}
            className="ns-neuro-select"
            aria-label="Select action to simulate"
          >
            {registeredActions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <textarea
            rows={2}
            value={testParams}
            onChange={(e) => setTestParams(e.target.value)}
            className="ns-neuro-textarea"
            aria-label="Action JSON parameters"
          />
          <button
            type="button"
            className="ns-btn"
            onClick={() => onSimulateAction(testAction, testParams)}
          >
            <Play size={12} />
            Run Action Locally
          </button>
        </div>
        {lastAction && (
          <div className={`ns-neuro-last ${lastAction.success ? 'is-ok' : 'is-err'}`}>
            <strong>{lastAction.name}</strong> ({lastAction.source}): {lastAction.message.slice(0, 110)}
          </div>
        )}
      </div>

      <div className="ns-neuro-traffic-wrap">
        <div className="ns-neuro-traffic-head">
          <span className="ns-sidebar-label" style={{ margin: 0 }}>
            SDK Traffic ({traffic.length})
          </span>
          <button type="button" className="ns-icon-btn" onClick={onClearTraffic} title="Clear traffic log">
            <Trash2 size={12} />
          </button>
        </div>

        <div className="ns-neuro-traffic-list">
          {traffic.length === 0 ? (
            <div className="ns-file-meta">No WebSocket frames yet.</div>
          ) : (
            traffic.map((item) => (
              <div key={item.id} className={`ns-traffic-item is-${item.direction}`}>
                <div className="ns-traffic-top">
                  <span className="ns-traffic-dir">{item.direction.toUpperCase()}</span>
                  <span className="ns-traffic-cmd">{item.command}</span>
                  <span className="ns-traffic-time">{item.timestamp}</span>
                </div>
                <div className="ns-traffic-msg">{item.summary}</div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
