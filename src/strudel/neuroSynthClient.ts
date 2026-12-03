import { samples } from '@strudel/webaudio';

export interface VocalRenderRequest {
  name: string;
  lyrics: string;
  notes: string;
  durations?: string;
  bpm?: number;
  lang?: 'en' | 'ja';
  cycles?: number;
  expressiveness?: number;
  gender?: number;
  steps?: number;
}

export interface VocalRenderResult {
  sampleName: string;
  layerName: string;
  fileId: string;
  audioUrl: string;
  bpm: number;
  cycles: number;
  durationSec: number;
  renderMs: number;
  cached: boolean;
  provider: string;
  phonemeCount: number;
}

export interface VocalDownloadStatus {
  state: 'idle' | 'downloading' | 'extracting' | 'ready' | 'error';
  progress: number;
  stage: string;
  error?: string | null;
  installed?: boolean;
}

export interface NeuroSynthHealth {
  status: 'ok' | 'models_missing' | string;
  models_ready?: boolean;
  model?: string;
  vocoder?: string;
  provider?: string | null;
  models_dir?: string;
  sample_rate?: number;
  cached_phrases?: number;
  download?: VocalDownloadStatus;
}

export function sanitizeVocalName(rawName: string): string {
  const cleaned = rawName
    .toLowerCase()
    .trim()
    .replace(/^vocal[_-]?/i, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'lead';
}

export async function checkNeuroSynthHealth(timeoutMs = 2000): Promise<NeuroSynthHealth | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('/api/neurosynth/health', {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as NeuroSynthHealth;
    return data?.status ? data : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function triggerModelDownload(): Promise<VocalDownloadStatus | null> {
  try {
    const res = await fetch('/api/neurosynth/models/download', { method: 'POST' });
    if (!res.ok) return null;
    return (await res.json()) as VocalDownloadStatus;
  } catch {
    return null;
  }
}

interface ServerRenderResponse {
  file_id: string;
  audio_url: string;
  bpm: number;
  cycles: number;
  duration_sec: number;
  sample_rate: number;
  render_ms: number;
  cached: boolean;
  provider: string;
  phoneme_count: number;
}

export async function renderVocalPhrase(
  req: VocalRenderRequest,
  registerSample: (map: Record<string, string>) => unknown = (map) => samples(map),
): Promise<VocalRenderResult> {
  const shortName = sanitizeVocalName(req.name);
  const sampleName = `vocal_${shortName}`;
  const layerName = `vocal_${shortName}`;

  const body = {
    lyrics: req.lyrics,
    notes: req.notes,
    durations: req.durations ?? '1',
    bpm: req.bpm ?? 120,
    lang: req.lang ?? 'en',
    ...(req.cycles !== undefined ? { cycles: req.cycles } : {}),
    ...(req.expressiveness !== undefined ? { expressiveness: req.expressiveness } : {}),
    ...(req.gender !== undefined ? { gender: req.gender } : {}),
    ...(req.steps !== undefined ? { steps: req.steps } : {}),
  };

  let response: Response;
  try {
    response = await fetch('/api/neurosynth/render', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(
      `NeuroSynth vocal sidecar is offline (${err instanceof Error ? err.message : String(err)}). Start it with "npm run vocals".`,
    );
  }

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const errJson = (await response.json()) as { detail?: string };
      if (errJson?.detail) detail = errJson.detail;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(`NeuroSynth render failed: ${detail}`);
  }

  const data = (await response.json()) as ServerRenderResponse;
  await Promise.resolve(registerSample({ [sampleName]: data.audio_url }));

  return {
    sampleName,
    layerName,
    fileId: data.file_id,
    audioUrl: data.audio_url,
    bpm: data.bpm,
    cycles: data.cycles,
    durationSec: data.duration_sec,
    renderMs: data.render_ms,
    cached: data.cached,
    provider: data.provider,
    phonemeCount: data.phoneme_count,
  };
}
