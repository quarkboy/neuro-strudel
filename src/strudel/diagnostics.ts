export type DiagnosticKind = 'syntax' | 'mini-notation' | 'runtime' | 'safety' | 'event-limit';

export interface EvaluationDiagnostic {
  kind: DiagnosticKind;
  message: string;
  line?: number;
  column?: number;
  snippet?: string;
  hints: string[];
}

export function levenshtein(a: string, b: string): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  if (s === t) return 0;
  if (s.length === 0) return t.length;
  if (t.length === 0) return s.length;

  const prev = new Array<number>(t.length + 1);
  const curr = new Array<number>(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;

  for (let i = 1; i <= s.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= t.length; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= t.length; j++) prev[j] = curr[j];
  }
  return prev[t.length];
}

export function findClosestMatches(
  target: string,
  candidates: Iterable<string>,
  maxDistance = 3,
  limit = 4,
): string[] {
  const normalizedTarget = target.trim().toLowerCase();
  if (!normalizedTarget) return [];

  const scored: Array<{ name: string; score: number }> = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    const lower = candidate.toLowerCase();
    const dist = levenshtein(normalizedTarget, lower);
    const substringBonus = lower.includes(normalizedTarget) || normalizedTarget.includes(lower) ? -0.5 : 0;
    if (dist <= maxDistance || substringBonus < 0) {
      scored.push({ name: candidate, score: dist + substringBonus });
    }
  }

  scored.sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  return scored.slice(0, limit).map((entry) => entry.name);
}

export function buildCodeSnippet(code: string, line?: number, column?: number): string | undefined {
  if (!line || line < 1) return undefined;
  const lines = code.replace(/\r\n/g, '\n').split('\n');
  if (line > lines.length) return undefined;

  const start = Math.max(1, line - 1);
  const end = Math.min(lines.length, line + 1);
  const width = String(end).length;
  const out: string[] = [];

  for (let ln = start; ln <= end; ln++) {
    const marker = ln === line ? '>' : ' ';
    const numStr = String(ln).padStart(width, ' ');
    out.push(`${marker} ${numStr} | ${lines[ln - 1]}`);
    if (ln === line && column && column > 0) {
      const prefixLen = 2 + width + 3; // "> " + width + " | "
      const caretPad = ' '.repeat(prefixLen + Math.max(0, column - 1));
      out.push(`${caretPad}^`);
    }
  }

  return out.join('\n');
}

function extractLocation(err: unknown): { line?: number; column?: number } {
  if (err && typeof err === 'object') {
    const anyErr = err as {
      loc?: { line?: number; column?: number };
      lineNumber?: number;
      columnNumber?: number;
      message?: string;
    };
    if (typeof anyErr.loc?.line === 'number') {
      return {
        line: anyErr.loc.line,
        column: typeof anyErr.loc.column === 'number' ? anyErr.loc.column + 1 : undefined,
      };
    }
    if (typeof anyErr.lineNumber === 'number') {
      return { line: anyErr.lineNumber, column: anyErr.columnNumber };
    }
    const msg = anyErr.message ?? '';
    const match = msg.match(/\((\d+):(\d+)\)/);
    if (match) {
      return { line: Number(match[1]), column: Number(match[2]) };
    }
  }
  return {};
}

function detectUnbalancedMiniBrackets(code: string): string | null {
  const stringLiterals = code.match(/"([^"\\]|\\.)*"|`([^`\\]|\\.)*`/g) ?? [];
  const pairs: Array<[string, string]> = [
    ['[', ']'],
    ['<', '>'],
    ['(', ')'],
  ];

  for (const literal of stringLiterals) {
    const inner = literal.slice(1, -1);
    for (const [open, close] of pairs) {
      let balance = 0;
      for (const ch of inner) {
        if (ch === open) balance++;
        else if (ch === close) balance--;
        if (balance < 0) {
          return `Mini-notation string ${literal} has an extra closing "${close}".`;
        }
      }
      if (balance > 0) {
        return `Mini-notation string ${literal} is missing a closing "${close}".`;
      }
    }
  }
  return null;
}

export function buildDiagnosticFromError(
  err: unknown,
  code: string,
  options: {
    kind?: DiagnosticKind;
    line?: number;
    column?: number;
    knownSymbols?: Iterable<string>;
    knownMethods?: Iterable<string>;
  } = {},
): EvaluationDiagnostic {
  const message = err instanceof Error ? err.message : String(err);
  const loc = extractLocation(err);
  const line = options.line ?? loc.line;
  const column = options.column ?? loc.column;

  let kind: DiagnosticKind = options.kind ?? 'runtime';
  const hints: string[] = [];

  if (!options.kind) {
    if (/unexpected token|unterminated|parsing error|syntaxerror/i.test(message)) {
      kind = 'syntax';
    } else if (/mini|notation|unexpected character|expected .* in/i.test(message)) {
      kind = 'mini-notation';
    }
  }

  const refMatch = message.match(/([a-zA-Z_$][a-zA-Z0-9_$]*)\s+is not defined/);
  if (refMatch && options.knownSymbols) {
    const missing = refMatch[1];
    const matches = findClosestMatches(missing, options.knownSymbols, 3, 4);
    if (matches.length > 0) {
      hints.push(`Unknown identifier "${missing}". Did you mean: ${matches.join(', ')}?`);
    } else {
      hints.push(`Unknown identifier "${missing}". Use lookup_docs to check valid Strudel functions.`);
    }
  }

  const methodMatch = message.match(/\.([a-zA-Z_$][a-zA-Z0-9_$]*)\s+is not a function/) ||
    message.match(/([a-zA-Z_$][a-zA-Z0-9_$]*)\s+is not a function/);
  if (methodMatch && options.knownMethods) {
    const missing = methodMatch[1];
    const matches = findClosestMatches(missing, options.knownMethods, 3, 4);
    if (matches.length > 0) {
      hints.push(`Unknown method "${missing}". Closest Pattern methods: ${matches.map((m) => `.${m}()`).join(', ')}.`);
    }
  }

  const bracketWarning = detectUnbalancedMiniBrackets(code);
  if (bracketWarning) {
    if (kind === 'runtime') kind = 'mini-notation';
    hints.push(bracketWarning);
  }

  if (/unexpected ast format without body expression/i.test(message)) {
    hints.push('End your code with a pattern expression or $: layer rather than a bare declaration or semicolon.');
  }

  return {
    kind,
    message,
    line,
    column,
    snippet: buildCodeSnippet(code, line, column),
    hints,
  };
}

export function formatDiagnosticText(diag: EvaluationDiagnostic): string {
  const loc = diag.line ? ` (line ${diag.line}${diag.column ? `, col ${diag.column}` : ''})` : '';
  const parts = [`[${diag.kind.toUpperCase()}]${loc} ${diag.message}`];
  if (diag.snippet) {
    parts.push(diag.snippet);
  }
  if (diag.hints.length > 0) {
    parts.push(...diag.hints.map((h) => `Hint: ${h}`));
  }
  return parts.join('\n');
}
