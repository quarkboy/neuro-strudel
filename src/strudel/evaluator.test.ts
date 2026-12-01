import { describe, expect, it, vi } from 'vitest';
import { dryRunEvaluate } from './evaluator';
import { checkStaticSafety } from './safetyGuard';
import { STARTER_PATTERNS } from './starterPatterns';

describe('safetyGuard & dryRunEvaluate', () => {
  it('evaluates multi-layer Strudel patterns and extracts accurate musical telemetry', async () => {
    const code = `setcpm(116 / 4)

// @layer drums
$: s("bd*4, [~ sd]*2").gain(0.85)

// @layer bass
$: note("e1 g1 a1 b1").s("sawtooth").gain(0.7)

// @layer lead
$_: note("e4 g4").s("square")
`;

    const result = await dryRunEvaluate(code, {
      knownSounds: ['bd', 'sd', 'sawtooth', 'square', 'triangle', 'sine'],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.telemetry.bpm).toBe(116);
    expect(result.telemetry.activeLayerCount).toBe(2);
    expect(result.telemetry.mutedLayerCount).toBe(1);
    expect(result.telemetry.totalEventsPerCycle).toBe(10); // 4 bd + 2 sd + 4 bass notes
    expect(result.telemetry.isSilent).toBe(false);

    const bass = result.telemetry.layers.find((l) => l.name === 'bass');
    expect(bass?.eventsPerCycle).toBe(4);
    expect(bass?.sounds).toContain('sawtooth');
    expect(bass?.pitchRange).toMatchObject({ minNote: 'e1', maxNote: 'b1' });
  });

  it('validates all built-in starter patterns cleanly', async () => {
    for (const starter of STARTER_PATTERNS) {
      const result = await dryRunEvaluate(starter.code);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.telemetry.totalEventsPerCycle).toBeGreaterThan(0);
      }
    }
  });

  it('returns structured syntax & mini-notation diagnostics with snippets and hints', async () => {
    const jsError = await dryRunEvaluate('setcpm(120 / 4)\n$: s("bd"');
    expect(jsError.ok).toBe(false);
    if (!jsError.ok) {
      expect(jsError.diagnostic.kind).toBe('syntax');
      expect(jsError.diagnostic.line).toBe(2);
      expect(jsError.diagnostic.snippet).toContain('2 | $: s("bd"');
    }

    const miniError = await dryRunEvaluate('$: s("bd [hh sd")');
    expect(miniError.ok).toBe(false);
    if (!miniError.ok) {
      expect(miniError.diagnostic.kind).toBe('mini-notation');
      expect(miniError.diagnostic.hints.some((h) => h.includes('closing "]"'))).toBe(true);
    }
  });

  it('blocks unsafe browser globals and infinite loops while allowing safe strings/properties', () => {
    expect(checkStaticSafety('window.location.href = "x"').safe).toBe(false);
    expect(checkStaticSafety('fetch("https://evil.test")').safe).toBe(false);
    expect(checkStaticSafety('eval("1+1")').safe).toBe(false);
    expect(checkStaticSafety('while (true) {}').safe).toBe(false);
    expect(checkStaticSafety('for (;;) {}').safe).toBe(false);

    // Harmless strings or property names are allowed
    expect(checkStaticSafety('$: s("window").note("c3")').safe).toBe(true);
    expect(checkStaticSafety('const cfg = { location: "studio" }; $: s("bd")').safe).toBe(true);
  });

  it('rejects event bombs exceeding maxEventsPerCycle', async () => {
    const result = await dryRunEvaluate('$: s("bd*500")', { maxEventsPerCycle: 256 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.diagnostic.kind).toBe('event-limit');
      expect(result.diagnostic.message).toContain('500 events');
    }
  });

  it('provides fuzzy suggestions for unknown sounds and unknown Pattern methods', async () => {
    const badSound = await dryRunEvaluate('$: note("c3 e3").s("sawtooh")', {
      knownSounds: ['sawtooth', 'square', 'triangle', 'sine'],
    });
    expect(badSound.ok).toBe(true);
    if (badSound.ok) {
      expect(badSound.telemetry.warnings.some((w) => w.includes('sawtooth'))).toBe(true);
    }

    const badMethod = await dryRunEvaluate('$: s("bd").gaen(0.5)');
    expect(badMethod.ok).toBe(false);
    if (!badMethod.ok) {
      expect(badMethod.diagnostic.hints.some((h) => h.includes('.gain()'))).toBe(true);
    }
  });

  it('preserves global Strudel Pattern.prototype.p and setcpm even when dryRunEvaluate fails', async () => {
    const sentinelP = vi.fn();
    const globals = globalThis as Record<string, unknown>;
    const prevSetCpm = globals.setcpm;

    const { Pattern } = await import('@strudel/core');
    const origP = Pattern.prototype.p;
    Pattern.prototype.p = sentinelP as typeof origP;
    globals.setcpm = prevSetCpm;

    try {
      await dryRunEvaluate('$: note("c3").nonExistentMethod123()');
      expect(Pattern.prototype.p).toBe(sentinelP);
      expect(globals.setcpm).toBe(prevSetCpm);
    } finally {
      Pattern.prototype.p = origP;
    }
  });
});
