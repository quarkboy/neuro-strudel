import { parse } from 'acorn';
import { walk } from 'estree-walker';

export interface SafetyViolation {
  kind: 'safety' | 'syntax';
  message: string;
  line?: number;
  column?: number;
}

export type StaticSafetyResult =
  | { safe: true }
  | { safe: false; violation: SafetyViolation };

const BLOCKED_IDENTIFIERS = new Set([
  'window',
  'document',
  'globalThis',
  'self',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'navigator',
  'location',
  'eval',
  'Function',
  'importScripts',
  'Worker',
  'SharedWorker',
  'process',
  'require',
]);

interface AcornLocNode {
  type: string;
  name?: string;
  computed?: boolean;
  value?: unknown;
  test?: AcornLocNode | null;
  loc?: {
    start: { line: number; column: number };
  };
}

export function checkStaticSafety(code: string): StaticSafetyResult {
  let ast: AcornLocNode;
  try {
    ast = parse(code, {
      ecmaVersion: 2022,
      allowAwaitOutsideFunction: true,
      locations: true,
    }) as unknown as AcornLocNode;
  } catch (err) {
    const parseErr = err as Error & { loc?: { line: number; column: number } };
    return {
      safe: false,
      violation: {
        kind: 'syntax',
        message: parseErr.message || 'JavaScript syntax error',
        line: parseErr.loc?.line,
        column: parseErr.loc?.column !== undefined ? parseErr.loc.column + 1 : undefined,
      },
    };
  }

  let violation: SafetyViolation | null = null;

  walk(ast as unknown as Parameters<typeof walk>[0], {
    enter(rawNode, rawParent, prop) {
      if (violation) {
        this.skip();
        return;
      }

      const node = rawNode as unknown as AcornLocNode;
      const parent = rawParent as unknown as AcornLocNode | null;

      if (node.type === 'WhileStatement' || node.type === 'DoWhileStatement') {
        violation = {
          kind: 'safety',
          message: 'while / do-while loops are blocked in Strudel patterns to prevent audio freezes. Use Strudel pattern repetition (*, fast, slow, struct) instead.',
          line: node.loc?.start.line,
          column: node.loc?.start.column !== undefined ? node.loc.start.column + 1 : undefined,
        };
        this.skip();
        return;
      }

      if (node.type === 'ForStatement') {
        const isInfinite =
          !node.test || (node.test.type === 'Literal' && Boolean(node.test.value));
        if (isInfinite) {
          violation = {
            kind: 'safety',
            message: 'Unbounded for(;;) loops are blocked in Strudel patterns to prevent audio freezes.',
            line: node.loc?.start.line,
            column: node.loc?.start.column !== undefined ? node.loc.start.column + 1 : undefined,
          };
          this.skip();
          return;
        }
      }

      if (node.type === 'ImportExpression') {
        violation = {
          kind: 'safety',
          message: 'Dynamic import() is blocked inside live pattern code.',
          line: node.loc?.start.line,
          column: node.loc?.start.column !== undefined ? node.loc.start.column + 1 : undefined,
        };
        this.skip();
        return;
      }

      if (node.type === 'Identifier' && node.name && BLOCKED_IDENTIFIERS.has(node.name)) {
        const isMemberProp = parent?.type === 'MemberExpression' && prop === 'property' && !parent.computed;
        const isObjectKey = parent?.type === 'Property' && prop === 'key' && !parent.computed;
        const isMethodKey = parent?.type === 'MethodDefinition' && prop === 'key' && !parent.computed;
        const isLabel = parent?.type === 'LabeledStatement' && prop === 'label';

        if (!isMemberProp && !isObjectKey && !isMethodKey && !isLabel) {
          violation = {
            kind: 'safety',
            message: `Access to "${node.name}" is blocked in pattern code for stream safety.`,
            line: node.loc?.start.line,
            column: node.loc?.start.column !== undefined ? node.loc.start.column + 1 : undefined,
          };
          this.skip();
        }
      }
    },
  });

  if (violation) {
    return { safe: false, violation };
  }
  return { safe: true };
}
