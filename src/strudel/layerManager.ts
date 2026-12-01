export type LayerState = 'active' | 'muted' | 'solo';

export interface LayerBlock {
  name: string;
  state: LayerState;
  comment?: string;
  expression: string;
  startLine: number;
  endLine: number;
  annotated: boolean;
}

export type DocumentSegment =
  | { kind: 'raw'; text: string }
  | { kind: 'layer'; layer: LayerBlock };

export interface ParsedDocument {
  segments: DocumentSegment[];
  layers: LayerBlock[];
  bpm: number | null;
}

export interface LayerMutationResult {
  ok: boolean;
  code: string;
  layers: LayerBlock[];
  message: string;
  changed: boolean;
}

const MIN_BPM = 40;
const MAX_BPM = 240;

const LAYER_ANNOTATION_RE = /^\s*\/\/\s*@layer\s+([a-zA-Z0-9_-]+)(?:\s*(?:—|--|-|:)\s*(.+?))?\s*$/;
const LAYER_PREFIX_RE = /^\s*(S\$|\$_|\$)\s*:\s*(.*)$/;

export function normalizeLayerName(name: string): string {
  const cleaned = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'layer';
}

export function stripLeadingLayerPrefix(expr: string): string {
  const trimmed = expr.trim();
  const lines = trimmed.split(/\r?\n/);
  if (lines.length === 0) return '';

  // Strip optional leading // @layer line if an LLM pasted it into expression
  let startIdx = 0;
  if (LAYER_ANNOTATION_RE.test(lines[0])) {
    startIdx = 1;
  }
  if (startIdx >= lines.length) return '';

  const match = lines[startIdx].match(LAYER_PREFIX_RE);
  if (match) {
    lines[startIdx] = match[2];
  }
  return lines.slice(startIdx).join('\n').trim();
}

export function extractBpmFromCode(code: string): number | null {
  // Match setcpm(112 / 4) or setCpm(112/4)
  const divMatch = code.match(/\bset[cC]pm\s*\(\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*\)/);
  if (divMatch) {
    const num = Number(divMatch[1]);
    const den = Number(divMatch[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Math.round((num / den) * 4 * 100) / 100;
    }
  }

  // Match setcpm(28) -> 28 * 4 = 112 BPM
  const directCpmMatch = code.match(/\bset[cC]pm\s*\(\s*(\d+(?:\.\d+)?)\s*\)/);
  if (directCpmMatch) {
    const cpm = Number(directCpmMatch[1]);
    if (Number.isFinite(cpm) && cpm > 0) {
      return Math.round(cpm * 4 * 100) / 100;
    }
  }

  // Match setcps(0.5) -> 0.5 * 60 * 4 = 120 BPM
  const cpsMatch = code.match(/\bset[cC]ps\s*\(\s*(\d+(?:\.\d+)?)\s*\)/);
  if (cpsMatch) {
    const cps = Number(cpsMatch[1]);
    if (Number.isFinite(cps) && cps > 0) {
      return Math.round(cps * 60 * 4 * 100) / 100;
    }
  }

  return null;
}

function prefixToState(prefix: string): LayerState {
  if (prefix === '$_') return 'muted';
  if (prefix === 'S$') return 'solo';
  return 'active';
}

function stateToPrefix(state: LayerState): string {
  if (state === 'muted') return '$_:';
  if (state === 'solo') return 'S$:';
  return '$:';
}

function updateDelimitersDepth(line: string, state: { paren: number; bracket: number; brace: number; inBlockComment: boolean }): void {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];

    if (state.inBlockComment) {
      if (ch === '*' && next === '/') {
        state.inBlockComment = false;
        i++;
      }
      continue;
    }

    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      break;
    }
    if (ch === '/' && next === '*') {
      state.inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }

    if (ch === '(') state.paren++;
    else if (ch === ')') state.paren = Math.max(0, state.paren - 1);
    else if (ch === '[') state.bracket++;
    else if (ch === ']') state.bracket = Math.max(0, state.bracket - 1);
    else if (ch === '{') state.brace++;
    else if (ch === '}') state.brace = Math.max(0, state.brace - 1);
  }
}

function lineEndsWithContinuation(line: string): boolean {
  const withoutComment = line.replace(/\/\/.*$/, '').trimEnd();
  return /(?:\.|,|=>|\(|\{|\[|\+|-|\*|\/|\?|:)$/.test(withoutComment);
}

export function parseDocument(code: string): ParsedDocument {
  const normalized = code.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const segments: DocumentSegment[] = [];
  const layers: LayerBlock[] = [];
  let rawBuffer: string[] = [];
  let anonymousCount = 0;

  const flushRaw = () => {
    if (rawBuffer.length > 0) {
      segments.push({ kind: 'raw', text: rawBuffer.join('\n') });
      rawBuffer = [];
    }
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const annotationMatch = line.match(LAYER_ANNOTATION_RE);

    let layerStartIdx = i;
    let annotated = false;
    let layerName: string | undefined;
    let layerComment: string | undefined;
    let prefixMatch: RegExpMatchArray | null = null;

    if (annotationMatch && i + 1 < lines.length) {
      const nextMatch = lines[i + 1].match(LAYER_PREFIX_RE);
      if (nextMatch) {
        annotated = true;
        layerName = normalizeLayerName(annotationMatch[1]);
        layerComment = annotationMatch[2]?.trim() || undefined;
        prefixMatch = nextMatch;
        i += 1; // advance to $: line
      }
    }

    if (!prefixMatch) {
      prefixMatch = line.match(LAYER_PREFIX_RE);
    }

    if (!prefixMatch) {
      rawBuffer.push(line);
      i += 1;
      continue;
    }

    flushRaw();

    const state = prefixToState(prefixMatch[1]);
    if (!layerName) {
      anonymousCount += 1;
      layerName = `layer_${anonymousCount}`;
    }

    const exprLines: string[] = [prefixMatch[2]];
    const depth = { paren: 0, bracket: 0, brace: 0, inBlockComment: false };
    updateDelimitersDepth(prefixMatch[2], depth);

    let endIdx = i;
    let j = i + 1;
    while (j < lines.length) {
      const candidate = lines[j];
      const hasOpenDepth = depth.paren > 0 || depth.bracket > 0 || depth.brace > 0 || depth.inBlockComment;

      if (hasOpenDepth) {
        exprLines.push(candidate);
        updateDelimitersDepth(candidate, depth);
        endIdx = j;
        j++;
        continue;
      }

      const trimmed = candidate.trim();
      if (trimmed === '') {
        break;
      }

      // Continue if next line is a chained method call (.gain(...)) or comment inside a chain followed by .method
      if (trimmed.startsWith('.')) {
        exprLines.push(candidate);
        updateDelimitersDepth(candidate, depth);
        endIdx = j;
        j++;
        continue;
      }

      if (lineEndsWithContinuation(exprLines[exprLines.length - 1])) {
        exprLines.push(candidate);
        updateDelimitersDepth(candidate, depth);
        endIdx = j;
        j++;
        continue;
      }

      break;
    }

    const layer: LayerBlock = {
      name: layerName,
      state,
      comment: layerComment,
      expression: exprLines.join('\n').trimEnd(),
      startLine: layerStartIdx + 1,
      endLine: endIdx + 1,
      annotated,
    };

    layers.push(layer);
    segments.push({ kind: 'layer', layer });
    i = endIdx + 1;
  }

  flushRaw();

  return {
    segments,
    layers,
    bpm: extractBpmFromCode(normalized),
  };
}

function serializeLayer(layer: LayerBlock): string {
  const prefix = stateToPrefix(layer.state);
  const expr = layer.expression.trim();
  const header = layer.comment
    ? `// @layer ${layer.name} — ${layer.comment}`
    : `// @layer ${layer.name}`;

  if (layer.annotated || !layer.name.startsWith('layer_')) {
    return `${header}\n${prefix} ${expr}`;
  }
  return `${prefix} ${expr}`;
}

export function serializeDocument(segments: DocumentSegment[]): string {
  const parts: string[] = [];
  for (const seg of segments) {
    if (seg.kind === 'raw') {
      parts.push(seg.text);
    } else {
      parts.push(serializeLayer(seg.layer));
    }
  }
  // Collapse runs of 3+ blank lines down to 2 newlines while preserving clean spacing
  return parts.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').replace(/\n*$/, '\n');
}

export function upsertLayer(
  code: string,
  name: string,
  expression: string,
  options: { comment?: string; state?: LayerState } = {},
): LayerMutationResult {
  const targetName = normalizeLayerName(name);
  const cleanExpr = stripLeadingLayerPrefix(expression);
  if (!cleanExpr) {
    return {
      ok: false,
      code,
      layers: parseDocument(code).layers,
      message: `Layer "${targetName}" expression cannot be empty.`,
      changed: false,
    };
  }

  const parsed = parseDocument(code);
  const existingIdx = parsed.segments.findIndex(
    (seg) => seg.kind === 'layer' && seg.layer.name === targetName,
  );

  if (existingIdx !== -1) {
    const existingSeg = parsed.segments[existingIdx] as { kind: 'layer'; layer: LayerBlock };
    const prevLayer = existingSeg.layer;
    parsed.segments[existingIdx] = {
      kind: 'layer',
      layer: {
        ...prevLayer,
        annotated: true,
        state: options.state ?? prevLayer.state,
        comment: options.comment !== undefined ? options.comment.trim() || undefined : prevLayer.comment,
        expression: cleanExpr,
      },
    };
    const nextCode = serializeDocument(parsed.segments);
    const reparsed = parseDocument(nextCode);
    return {
      ok: true,
      code: nextCode,
      layers: reparsed.layers,
      message: `Updated layer "${targetName}" (${options.state ?? prevLayer.state}).`,
      changed: nextCode !== code,
    };
  }

  const newLayer: LayerBlock = {
    name: targetName,
    state: options.state ?? 'active',
    comment: options.comment?.trim() || undefined,
    expression: cleanExpr,
    startLine: 0,
    endLine: 0,
    annotated: true,
  };

  if (parsed.segments.length > 0) {
    const last = parsed.segments[parsed.segments.length - 1];
    if (last.kind === 'raw' && last.text.trim() === '') {
      parsed.segments.pop();
    }
    parsed.segments.push({ kind: 'raw', text: '' });
  }
  parsed.segments.push({ kind: 'layer', layer: newLayer });

  const nextCode = serializeDocument(parsed.segments);
  const reparsed = parseDocument(nextCode);
  return {
    ok: true,
    code: nextCode,
    layers: reparsed.layers,
    message: `Added layer "${targetName}" (${newLayer.state}).`,
    changed: true,
  };
}

export function setLayerState(
  code: string,
  name: string,
  action: 'active' | 'muted' | 'solo' | 'remove',
): LayerMutationResult {
  const targetName = normalizeLayerName(name);
  const parsed = parseDocument(code);
  const targetIdx = parsed.segments.findIndex(
    (seg) => seg.kind === 'layer' && seg.layer.name === targetName,
  );

  if (targetIdx === -1) {
    const available = parsed.layers.map((l) => l.name);
    return {
      ok: false,
      code,
      layers: parsed.layers,
      message: `Layer "${targetName}" not found. Available layers: ${available.length ? available.join(', ') : '(none)'}.`,
      changed: false,
    };
  }

  if (action === 'remove') {
    parsed.segments.splice(targetIdx, 1);
    const nextCode = serializeDocument(parsed.segments);
    const reparsed = parseDocument(nextCode);
    return {
      ok: true,
      code: nextCode,
      layers: reparsed.layers,
      message: `Removed layer "${targetName}".`,
      changed: true,
    };
  }

  let soloNote = '';
  if (action === 'solo') {
    for (const seg of parsed.segments) {
      if (seg.kind === 'layer' && seg.layer.state === 'solo' && seg.layer.name !== targetName) {
        seg.layer.state = 'active';
      }
    }
  } else if (action === 'active') {
    const otherSolo = parsed.layers.find((l) => l.state === 'solo' && l.name !== targetName);
    if (otherSolo) {
      soloNote = ` Note: "${otherSolo.name}" is currently soloed, so only "${otherSolo.name}" will sound until un-soloed.`;
    }
  }

  const targetSeg = parsed.segments[targetIdx] as { kind: 'layer'; layer: LayerBlock };
  targetSeg.layer.state = action;

  const nextCode = serializeDocument(parsed.segments);
  const reparsed = parseDocument(nextCode);
  return {
    ok: true,
    code: nextCode,
    layers: reparsed.layers,
    message: `Layer "${targetName}" set to ${action}.${soloNote}`,
    changed: nextCode !== code,
  };
}

export function patchCode(
  code: string,
  search: string,
  replace: string,
): { ok: boolean; code: string; message: string; matchCount: number } {
  if (!search) {
    return {
      ok: false,
      code,
      message: 'Search text cannot be empty when patching code.',
      matchCount: 0,
    };
  }

  const parts = code.split(search);
  const matchCount = parts.length - 1;
  if (matchCount === 0) {
    return {
      ok: false,
      code,
      message: 'Search snippet was not found in the current code buffer.',
      matchCount: 0,
    };
  }
  if (matchCount > 1) {
    return {
      ok: false,
      code,
      message: `Search snippet matched ${matchCount} locations. Provide more surrounding context for a unique match.`,
      matchCount,
    };
  }

  const nextCode = parts.join(replace);
  return {
    ok: true,
    code: nextCode,
    message: 'Patched code snippet successfully.',
    matchCount: 1,
  };
}

export function setTempoInCode(
  code: string,
  bpm: number,
): { ok: boolean; code: string; bpm: number; clamped: boolean; message: string } {
  if (!Number.isFinite(bpm)) {
    return {
      ok: false,
      code,
      bpm: extractBpmFromCode(code) ?? 120,
      clamped: false,
      message: 'BPM must be a finite number.',
    };
  }

  const clampedBpm = Math.round(Math.min(MAX_BPM, Math.max(MIN_BPM, bpm)) * 100) / 100;
  const clamped = clampedBpm !== bpm;
  const tempoLine = `setcpm(${clampedBpm} / 4)`;

  const tempoRegex = /^([ \t]*)(?:set[cC]pm|set[cC]ps)\s*\([^)\n]*\)\s*;?[ \t]*$/m;
  let nextCode: string;
  if (tempoRegex.test(code)) {
    nextCode = code.replace(tempoRegex, `$1${tempoLine}`);
  } else {
    const lines = code.replace(/\r\n/g, '\n').split('\n');
    let insertIdx = 0;
    while (insertIdx < lines.length && (lines[insertIdx].trim().startsWith('//') || lines[insertIdx].trim() === '')) {
      if (LAYER_ANNOTATION_RE.test(lines[insertIdx])) break;
      insertIdx++;
    }
    lines.splice(insertIdx, 0, tempoLine, '');
    nextCode = lines.join('\n').replace(/\n{3,}/g, '\n\n');
  }

  return {
    ok: true,
    code: nextCode,
    bpm: clampedBpm,
    clamped,
    message: clamped
      ? `Tempo clamped to ${clampedBpm} BPM (allowed range ${MIN_BPM}–${MAX_BPM}).`
      : `Tempo set to ${clampedBpm} BPM.`,
  };
}

export function formatNumberedCode(code: string): string {
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  const width = String(lines.length).length;
  return lines.map((line, idx) => `${String(idx + 1).padStart(width, ' ')} | ${line}`).join('\n');
}
