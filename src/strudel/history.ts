export interface HistoryEntry {
  code: string;
  label: string;
  timestamp: number;
}

const DEFAULT_MAX_DEPTH = 50;

export class CodeHistoryStack {
  private readonly maxDepth: number;
  private entries: HistoryEntry[] = [];
  private cursor = -1;

  constructor(initialCode?: string, initialLabel = 'Initial sketch', maxDepth = DEFAULT_MAX_DEPTH) {
    this.maxDepth = Math.max(2, maxDepth);
    if (initialCode !== undefined) {
      this.reset(initialCode, initialLabel);
    }
  }

  reset(initialCode: string, label = 'Initial sketch'): void {
    this.entries = [{ code: initialCode, label, timestamp: Date.now() }];
    this.cursor = 0;
  }

  push(code: string, label = 'Edit'): boolean {
    const current = this.current();
    if (current && current.code === code) {
      return false;
    }

    // Discard any redo tail when branching from an earlier history point
    if (this.cursor < this.entries.length - 1) {
      this.entries = this.entries.slice(0, this.cursor + 1);
    }

    this.entries.push({ code, label, timestamp: Date.now() });

    if (this.entries.length > this.maxDepth) {
      const overflow = this.entries.length - this.maxDepth;
      this.entries.splice(0, overflow);
    }

    this.cursor = this.entries.length - 1;
    return true;
  }

  canUndo(): boolean {
    return this.cursor > 0;
  }

  canRedo(): boolean {
    return this.cursor >= 0 && this.cursor < this.entries.length - 1;
  }

  undo(): HistoryEntry | null {
    if (!this.canUndo()) return null;
    this.cursor -= 1;
    return this.entries[this.cursor];
  }

  redo(): HistoryEntry | null {
    if (!this.canRedo()) return null;
    this.cursor += 1;
    return this.entries[this.cursor];
  }

  current(): HistoryEntry | null {
    if (this.cursor < 0 || this.cursor >= this.entries.length) return null;
    return this.entries[this.cursor];
  }

  getState(): {
    canUndo: boolean;
    canRedo: boolean;
    undoLabel: string | null;
    redoLabel: string | null;
    length: number;
    index: number;
  } {
    return {
      canUndo: this.canUndo(),
      canRedo: this.canRedo(),
      undoLabel: this.canUndo() ? this.entries[this.cursor].label : null,
      redoLabel: this.canRedo() ? this.entries[this.cursor + 1].label : null,
      length: this.entries.length,
      index: this.cursor,
    };
  }
}
