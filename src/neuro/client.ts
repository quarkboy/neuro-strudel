import {
  parseAndValidateActionParams,
  type ForcePriority,
  type NeuroActionDefinition,
  type NeuroIncomingMessage,
  type NeuroOutgoingMessage,
} from './protocol';

export type NeuroConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface ActionExecutionResult {
  success: boolean;
  message: string;
}

export interface RegisteredActionEntry {
  definition: NeuroActionDefinition;
  handler: (params: Record<string, unknown>) => Promise<ActionExecutionResult> | ActionExecutionResult;
}

export interface SdkTrafficEntry {
  id: number;
  timestamp: string;
  direction: 'in' | 'out' | 'system';
  command: string;
  summary: string;
  ok?: boolean;
  payload?: string;
}

export interface ActionExecutedEvent {
  name: string;
  success: boolean;
  message: string;
  source: 'neuro' | 'local-test';
  timestamp: string;
}

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface NeuroClientOptions {
  gameName?: string;
  wsUrl?: string;
  autoReconnect?: boolean;
  actionTimeoutMs?: number;
  webSocketFactory?: (url: string) => WebSocketLike;
  onStatusChange?: (status: NeuroConnectionStatus, detail?: string) => void;
  onCharacterChange?: (characterName: string | null) => void;
  onTraffic?: (entry: SdkTrafficEntry) => void;
  onActionExecuted?: (event: ActionExecutedEvent) => void;
  onConnected?: () => void;
  onShutdown?: (kind: 'graceful' | 'immediate') => void;
}

const DEFAULT_WS_URL = 'ws://localhost:8000';
const WS_STORAGE_KEY = 'neuro-strudel:ws-url';
const WS_OPEN_STATE = 1;
const RECONNECT_DELAYS_MS = [1000, 2000, 4000, 8000, 10000];

export function resolveDefaultWsUrl(): string {
  try {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const fromQuery = params.get('ws')?.trim();
      if (fromQuery) return fromQuery;

      const fromStorage = window.localStorage?.getItem(WS_STORAGE_KEY)?.trim();
      if (fromStorage) return fromStorage;
    }
  } catch {
    // Ignore storage/location errors in restricted environments
  }
  return DEFAULT_WS_URL;
}

export function persistWsUrl(url: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(WS_STORAGE_KEY, url);
    }
  } catch {
    // Ignore storage quota/security errors
  }
}

export class NeuroSdkClient {
  private readonly gameName: string;
  private readonly actionTimeoutMs: number;
  private readonly webSocketFactory: (url: string) => WebSocketLike;

  private wsUrl: string;
  private autoReconnect: boolean;
  private socket: WebSocketLike | null = null;
  private status: NeuroConnectionStatus = 'disconnected';
  private characterName: string | null = null;
  private actions = new Map<string, RegisteredActionEntry>();

  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private manualDisconnect = false;
  private nextTrafficId = 1;

  private callbacks: Pick<
    NeuroClientOptions,
    'onStatusChange' | 'onCharacterChange' | 'onTraffic' | 'onActionExecuted' | 'onConnected' | 'onShutdown'
  >;

  constructor(options: NeuroClientOptions = {}) {
    this.gameName = options.gameName ?? 'Strudel Studio';
    this.wsUrl = options.wsUrl ?? resolveDefaultWsUrl();
    this.autoReconnect = options.autoReconnect ?? true;
    this.actionTimeoutMs = options.actionTimeoutMs ?? 15000;
    this.webSocketFactory =
      options.webSocketFactory ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
    this.callbacks = {
      onStatusChange: options.onStatusChange,
      onCharacterChange: options.onCharacterChange,
      onTraffic: options.onTraffic,
      onActionExecuted: options.onActionExecuted,
      onConnected: options.onConnected,
      onShutdown: options.onShutdown,
    };
  }

  getStatus(): NeuroConnectionStatus {
    return this.status;
  }

  getWsUrl(): string {
    return this.wsUrl;
  }

  getCharacterName(): string | null {
    return this.characterName;
  }

  getRegisteredActionNames(): string[] {
    return Array.from(this.actions.keys());
  }

  setAutoReconnect(enabled: boolean): void {
    this.autoReconnect = enabled;
    if (!enabled && this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  registerActions(entries: RegisteredActionEntry[]): void {
    const definitions: NeuroActionDefinition[] = [];
    for (const entry of entries) {
      this.actions.set(entry.definition.name, entry);
      definitions.push(entry.definition);
    }

    if (this.isOpen() && definitions.length > 0) {
      this.send({
        command: 'actions/register',
        game: this.gameName,
        data: { actions: definitions },
      });
    }
  }

  unregisterActions(actionNames: string[]): void {
    const removed: string[] = [];
    for (const name of actionNames) {
      if (this.actions.delete(name)) {
        removed.push(name);
      }
    }
    if (this.isOpen() && removed.length > 0) {
      this.send({
        command: 'actions/unregister',
        game: this.gameName,
        data: { action_names: removed },
      });
    }
  }

  connect(nextUrl?: string): void {
    if (nextUrl && nextUrl.trim()) {
      this.wsUrl = nextUrl.trim();
      persistWsUrl(this.wsUrl);
    }

    this.clearReconnectTimer();
    this.closeSocketOnly();
    this.manualDisconnect = false;
    this.setStatus('connecting', `Connecting to ${this.wsUrl}...`);
    this.emitTraffic('system', 'connect', `Connecting to ${this.wsUrl}...`);

    let socket: WebSocketLike;
    try {
      socket = this.webSocketFactory(this.wsUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus('error', msg);
      this.emitTraffic('system', 'error', `WebSocket creation failed: ${msg}`, false);
      this.scheduleReconnect();
      return;
    }

    this.socket = socket;

    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.reconnectAttempt = 0;
      this.setStatus('connected');
      this.emitTraffic('system', 'open', `Connected to ${this.wsUrl}`, true);

      this.send({
        command: 'startup',
        game: this.gameName,
      });

      const defs = Array.from(this.actions.values()).map((a) => a.definition);
      if (defs.length > 0) {
        this.send({
          command: 'actions/register',
          game: this.gameName,
          data: { actions: defs },
        });
      }

      this.callbacks.onConnected?.();
    };

    socket.onmessage = (ev) => {
      if (this.socket !== socket) return;
      this.handleRawMessage(ev.data);
    };

    socket.onerror = () => {
      if (this.socket !== socket) return;
      this.setStatus('error', 'WebSocket connection error');
      this.emitTraffic('system', 'error', 'WebSocket error occurred.', false);
    };

    socket.onclose = (ev) => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.characterName = null;
      this.callbacks.onCharacterChange?.(null);

      if (this.manualDisconnect) {
        this.setStatus('disconnected');
        this.emitTraffic('system', 'close', 'Disconnected by user.');
        return;
      }

      const reason = ev?.reason ? ` (${ev.reason})` : '';
      this.setStatus('disconnected', `Closed${reason}`);
      this.emitTraffic('system', 'close', `Connection closed${reason}.`, false);
      this.scheduleReconnect();
    };
  }

  disconnect(): void {
    this.manualDisconnect = true;
    this.clearReconnectTimer();
    this.closeSocketOnly();
    this.characterName = null;
    this.callbacks.onCharacterChange?.(null);
    this.setStatus('disconnected');
    this.emitTraffic('system', 'disconnect', 'Disconnected.');
  }

  sendContext(message: string, silent = true): boolean {
    if (!this.isOpen()) return false;
    return this.send({
      command: 'context',
      game: this.gameName,
      data: {
        message,
        silent,
      },
    });
  }

  forceActions(options: {
    state: string;
    query: string;
    actionNames?: string[];
    ephemeralContext?: boolean;
    priority?: ForcePriority;
  }): boolean {
    if (!this.isOpen()) return false;
    const actionNames =
      options.actionNames && options.actionNames.length > 0
        ? options.actionNames
        : this.getRegisteredActionNames();

    if (actionNames.length === 0) return false;

    return this.send({
      command: 'actions/force',
      game: this.gameName,
      data: {
        state: options.state,
        query: options.query,
        ephemeral_context: options.ephemeralContext ?? true,
        priority: options.priority ?? 'low',
        action_names: actionNames,
      },
    });
  }

  async simulateAction(
    name: string,
    params: Record<string, unknown> = {},
  ): Promise<ActionExecutionResult> {
    const entry = this.actions.get(name);
    if (!entry) {
      const res: ActionExecutionResult = {
        success: false,
        message: `Action "${name}" is not registered.`,
      };
      this.emitTraffic('system', 'local-test', `${name}: ${res.message}`, false);
      return res;
    }

    const validation = parseAndValidateActionParams(params, entry.definition.schema);
    if (!validation.ok) {
      const res: ActionExecutionResult = { success: false, message: validation.error };
      this.emitTraffic('system', 'local-test', `${name}: ${res.message}`, false);
      return res;
    }

    this.emitTraffic('in', 'action (local)', `${name} ${JSON.stringify(validation.params)}`);
    const result = await this.executeWithTimeout(entry, validation.params);
    this.emitTraffic('out', 'action/result (local)', `${name}: ${result.message}`, result.success);
    this.callbacks.onActionExecuted?.({
      name,
      success: result.success,
      message: result.message,
      source: 'local-test',
      timestamp: formatTime(),
    });
    return result;
  }

  private isOpen(): boolean {
    return this.socket !== null && this.socket.readyState === WS_OPEN_STATE;
  }

  private send(msg: NeuroOutgoingMessage): boolean {
    if (!this.isOpen() || !this.socket) return false;
    const serialized = JSON.stringify(msg);
    this.socket.send(serialized);

    const summary = summarizeOutgoing(msg);
    const ok = msg.command === 'action/result' ? msg.data.success : undefined;
    this.emitTraffic('out', msg.command, summary, ok, serialized);
    return true;
  }

  private handleRawMessage(raw: unknown): void {
    const text = typeof raw === 'string' ? raw : String(raw ?? '');
    let msg: NeuroIncomingMessage;
    try {
      msg = JSON.parse(text) as NeuroIncomingMessage;
    } catch {
      this.emitTraffic('in', 'parse-error', `Invalid JSON frame: ${text.slice(0, 120)}`, false, text);
      return;
    }

    if (!msg || typeof msg !== 'object' || typeof msg.command !== 'string') {
      this.emitTraffic('in', 'invalid', 'Missing command field in incoming frame.', false, text);
      return;
    }

    switch (msg.command) {
      case 'startup': {
        const displayName = msg.data?.displayName || msg.data?.characterId || null;
        this.characterName = displayName;
        this.callbacks.onCharacterChange?.(displayName);
        this.emitTraffic(
          'in',
          'startup',
          displayName ? `Connected character: ${displayName}` : 'Startup acknowledged.',
          true,
          text,
        );
        break;
      }

      case 'actions/reregister_all': {
        this.emitTraffic('in', 'actions/reregister_all', 'Server requested full action re-registration.', true, text);
        const defs = Array.from(this.actions.values()).map((a) => a.definition);
        if (defs.length > 0) {
          this.send({
            command: 'actions/register',
            game: this.gameName,
            data: { actions: defs },
          });
        }
        break;
      }

      case 'shutdown/graceful':
      case 'shutdown/immediate': {
        const kind = msg.command === 'shutdown/immediate' ? 'immediate' : 'graceful';
        this.emitTraffic('in', msg.command, `Shutdown (${kind}) requested by server.`, true, text);
        this.callbacks.onShutdown?.(kind);
        this.send({
          command: 'shutdown/ready',
          game: this.gameName,
        });
        break;
      }

      case 'action': {
        void this.handleIncomingAction(msg.data, text);
        break;
      }

      default: {
        this.emitTraffic('in', (msg as { command: string }).command, 'Unhandled command received.', undefined, text);
      }
    }
  }

  private async handleIncomingAction(
    data: { id?: string; name?: string; data?: string | Record<string, unknown> } | undefined,
    rawText: string,
  ): Promise<void> {
    const id = data?.id;
    const name = data?.name;
    if (!id || !name) {
      this.emitTraffic('in', 'action', 'Malformed action request missing id or name.', false, rawText);
      return;
    }

    const preview =
      typeof data?.data === 'string'
        ? data.data.slice(0, 140)
        : data?.data
          ? JSON.stringify(data.data).slice(0, 140)
          : '{}';
    this.emitTraffic('in', 'action', `${name} ${preview}`, undefined, rawText);

    const entry = this.actions.get(name);
    if (!entry) {
      const msg = `Unknown action "${name}". Registered actions: ${this.getRegisteredActionNames().join(', ')}.`;
      this.send({
        command: 'action/result',
        game: this.gameName,
        data: { id, success: false, message: msg },
      });
      return;
    }

    const validation = parseAndValidateActionParams(data?.data, entry.definition.schema);
    if (!validation.ok) {
      this.send({
        command: 'action/result',
        game: this.gameName,
        data: { id, success: false, message: validation.error },
      });
      this.callbacks.onActionExecuted?.({
        name,
        success: false,
        message: validation.error,
        source: 'neuro',
        timestamp: formatTime(),
      });
      return;
    }

    const result = await this.executeWithTimeout(entry, validation.params);
    this.send({
      command: 'action/result',
      game: this.gameName,
      data: {
        id,
        success: result.success,
        message: result.message,
      },
    });
    this.callbacks.onActionExecuted?.({
      name,
      success: result.success,
      message: result.message,
      source: 'neuro',
      timestamp: formatTime(),
    });
  }

  private async executeWithTimeout(
    entry: RegisteredActionEntry,
    params: Record<string, unknown>,
  ): Promise<ActionExecutionResult> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const execPromise = Promise.resolve().then(() => entry.handler(params));
      const timeoutPromise = new Promise<ActionExecutionResult>((resolve) => {
        timer = setTimeout(() => {
          resolve({
            success: false,
            message: `Action "${entry.definition.name}" timed out after ${this.actionTimeoutMs}ms.`,
          });
        }, this.actionTimeoutMs);
      });

      return await Promise.race([execPromise, timeoutPromise]);
    } catch (err) {
      return {
        success: false,
        message: `Action "${entry.definition.name}" failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private scheduleReconnect(): void {
    if (!this.autoReconnect || this.manualDisconnect) return;
    this.clearReconnectTimer();

    const delay =
      RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
    this.reconnectAttempt++;
    this.emitTraffic('system', 'reconnect', `Reconnecting in ${(delay / 1000).toFixed(1)}s...`);

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualDisconnect) {
        this.connect();
      }
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private closeSocketOnly(): void {
    if (!this.socket) return;
    const old = this.socket;
    this.socket = null;
    old.onopen = null;
    old.onmessage = null;
    old.onerror = null;
    old.onclose = null;
    try {
      old.close();
    } catch {
      // Ignore close errors
    }
  }

  private setStatus(status: NeuroConnectionStatus, detail?: string): void {
    this.status = status;
    this.callbacks.onStatusChange?.(status, detail);
  }

  private emitTraffic(
    direction: SdkTrafficEntry['direction'],
    command: string,
    summary: string,
    ok?: boolean,
    payload?: string,
  ): void {
    this.callbacks.onTraffic?.({
      id: this.nextTrafficId++,
      timestamp: formatTime(),
      direction,
      command,
      summary,
      ok,
      payload,
    });
  }
}

function summarizeOutgoing(msg: NeuroOutgoingMessage): string {
  switch (msg.command) {
    case 'startup':
      return `game="${msg.game}"`;
    case 'context':
      return `${msg.data.silent ? '[silent] ' : ''}${msg.data.message.slice(0, 120)}`;
    case 'actions/register':
      return `Registered ${msg.data.actions.length} actions`;
    case 'actions/unregister':
      return `Unregistered ${msg.data.action_names.join(', ')}`;
    case 'actions/force':
      return `[${msg.data.priority ?? 'low'}] ${msg.data.query.slice(0, 100)}`;
    case 'action/result':
      return `${msg.data.success ? 'OK' : 'ERR'}: ${msg.data.message.slice(0, 120)}`;
    case 'shutdown/ready':
      return 'Shutdown ready acknowledged';
  }
}

function formatTime(): string {
  return new Date().toLocaleTimeString('en-US', { hour12: false });
}
