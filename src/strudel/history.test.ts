import { describe, expect, it } from 'vitest';
import { CodeHistoryStack } from './history';

describe('CodeHistoryStack', () => {
  it('deduplicates identical pushes, supports undo/redo, and truncates redo branch on edit', () => {
    const history = new CodeHistoryStack('v1', 'Init', 5);
    expect(history.canUndo()).toBe(false);
    expect(history.canRedo()).toBe(false);

    // Duplicate push ignored
    expect(history.push('v1', 'No-op')).toBe(false);
    expect(history.push('v2', 'Add drums')).toBe(true);
    expect(history.push('v3', 'Add bass')).toBe(true);

    expect(history.canUndo()).toBe(true);
    expect(history.undo()?.code).toBe('v2');
    expect(history.canRedo()).toBe(true);
    expect(history.redo()?.code).toBe('v3');

    expect(history.undo()?.code).toBe('v2');
    // Branching push drops v3
    expect(history.push('v2b', 'Alternate bass')).toBe(true);
    expect(history.canRedo()).toBe(false);
    expect(history.current()?.code).toBe('v2b');
  });

  it('caps history entries at maxDepth', () => {
    const history = new CodeHistoryStack('v0', 'Init', 3);
    history.push('v1', '1');
    history.push('v2', '2');
    history.push('v3', '3');

    expect(history.getState().length).toBe(3);
    expect(history.undo()?.code).toBe('v2');
    expect(history.undo()?.code).toBe('v1');
    expect(history.undo()).toBeNull();
  });
});
