declare module '@strudel/core' {
  export interface StrudelHap {
    whole?: { begin: { valueOf(): number }; end: { valueOf(): number } };
    part: { begin: { valueOf(): number }; end: { valueOf(): number } };
    value: Record<string, unknown> | string | number;
    duration: { valueOf(): number };
    hasOnset(): boolean;
  }

  export interface StrudelPattern {
    _Pattern?: boolean;
    queryArc(begin: number, end: number, context?: Record<string, unknown>): StrudelHap[];
    withState(fn: (state: { setControls(controls: Record<string, unknown>): unknown }) => unknown): StrudelPattern;
    p(id: string | number): StrudelPattern;
  }

  export function evalScope(...modules: Array<Record<string, unknown> | Promise<Record<string, unknown>>>): Promise<void>;
  export function evaluate(
    code: string,
    transpiler?: (input: string, options?: Record<string, unknown>) => unknown,
    transpilerOptions?: Record<string, unknown>,
  ): Promise<{ mode: string; pattern: unknown; meta?: Record<string, unknown> }>;
  export function isPattern(value: unknown): value is StrudelPattern;
  export function hush(): unknown;
  export function register(name: string, fn: (...args: unknown[]) => unknown): (...args: unknown[]) => unknown;
  export function stack(...patterns: StrudelPattern[]): StrudelPattern;
  export const silence: StrudelPattern;
  export const strudelScope: Record<string, unknown>;
  export const Pattern: {
    new (...args: unknown[]): StrudelPattern;
    prototype: Record<string, unknown> & {
      p?: (id: string | number) => StrudelPattern;
    };
  };
  export function logger(message: string, level?: string): void;
}

declare module '@strudel/mini' {
  export function mini(str: string): unknown;
}

declare module '@strudel/transpiler' {
  export interface TranspilerOptions {
    id?: string;
    wrapAsync?: boolean;
    addReturn?: boolean;
    emitMiniLocations?: boolean;
    emitWidgets?: boolean;
  }
  export function transpiler(
    input: string,
    options?: TranspilerOptions,
  ): {
    output: string;
    miniLocations?: unknown[];
    widgets?: unknown[];
  };
}

declare module '@strudel/webaudio' {
  export function initAudio(options?: {
    disableWorklets?: boolean;
    maxPolyphony?: number;
    audioDeviceName?: string;
    multiChannelOrbits?: boolean;
  }): Promise<void>;
  export function initAudioOnFirstClick(options?: Record<string, unknown>): Promise<void>;
  export function getAudioContext(): AudioContext;
  export function setAudioContext(context: AudioContext | null): AudioContext | null;
  export interface SuperdoughOutputHandle {
    channelMerger: ChannelMergerNode | null;
    destinationGain: GainNode | null;
    initializeAudio: () => void;
    reset: () => void;
    disconnect: () => void;
  }
  export interface SuperdoughControllerHandle {
    audioContext: AudioContext;
    output: SuperdoughOutputHandle;
    reset: () => void;
  }
  export function getSuperdoughAudioController(): SuperdoughControllerHandle;
  export function webaudioOutput(
    hap: unknown,
    deadline: number,
    hapDuration: number,
    cps: number,
    t: number,
  ): Promise<void>;
  export function registerSynthSounds(): void;
  export function samples(
    sampleMap: string | Record<string, unknown>,
    baseUrl?: string,
    options?: Record<string, unknown>,
  ): Promise<void>;
  export function aliasBank(pathOrMap: string | Record<string, string | string[]>): Promise<void>;
  export const soundMap: {
    get(): Record<string, unknown>;
    set(val: Record<string, unknown>): void;
    setKey(key: string, val: unknown): void;
  };
}

declare module '@strudel/soundfonts' {
  export function registerSoundfonts(): Promise<void> | void;
}

declare module '@strudel/tonal' {
  export const packageName: string;
}

declare module '@strudel/draw' {
  export function setTheme(theme: Record<string, unknown>): void;
}

declare module '@strudel/codemirror' {
  export interface StrudelReplState {
    schedulerError?: Error;
    evalError?: Error;
    code: string;
    activeCode: string;
    pattern: unknown;
    miniLocations: unknown[];
    widgets: unknown[];
    pending: boolean;
    started: boolean;
    isDirty?: boolean;
    error?: Error;
  }

  export interface StrudelMirrorOptions {
    root: HTMLElement;
    id?: string;
    initialCode?: string;
    prebake: () => Promise<void> | void;
    transpiler: (input: string, options?: Record<string, unknown>) => unknown;
    defaultOutput: (
      hap: unknown,
      deadline: number,
      hapDuration: number,
      cps: number,
      t: number,
    ) => unknown;
    getTime: () => number;
    bgFill?: boolean;
    solo?: boolean;
    onUpdateState?: (state: StrudelReplState) => void;
    onToggle?: (started: boolean) => void;
    onEvalError?: (err: Error) => void;
    beforeEval?: (ctx?: { code: string }) => Promise<void> | void;
    afterEval?: (ctx: { code: string; pattern: unknown; meta?: unknown }) => void;
  }

  export class StrudelMirror {
    code: string;
    root: HTMLElement;
    editor: {
      destroy: () => void;
      focus: () => void;
      state: { doc: { toString: () => string; length: number } };
    };
    drawer: {
      start: (scheduler: unknown) => void;
      stop: () => void;
    };
    repl: {
      scheduler: {
        started: boolean;
        cps: number;
        now: () => number;
        stop: () => void;
        start: () => void;
      };
      evaluate: (code: string, autostart?: boolean, shouldHush?: boolean) => Promise<unknown>;
      stop: () => void;
      setCode: (code: string) => void;
      state: StrudelReplState;
    };
    constructor(options: StrudelMirrorOptions);
    evaluate(autostart?: boolean): Promise<void>;
    stop(): Promise<void>;
    toggle(): Promise<void>;
    setCode(code: string): void;
    setTheme(theme: string): void;
    setFontSize(size: number): void;
    setFontFamily(family: string): void;
    updateSettings(settings: Record<string, unknown>): void;
    clear(): void;
  }
}
