import type { RefObject } from 'react';
import { Play, Square, FileCode2, Undo2, Redo2 } from 'lucide-react';
import type { HistoryStateSnapshot } from '../strudel/engine';

interface EditorPaneProps {
  editorHostRef: RefObject<HTMLDivElement>;
  filename: string;
  isDirty: boolean;
  isPlaying: boolean;
  history: HistoryStateSnapshot;
  onEvaluate: () => void;
  onStop: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

export function EditorPane({
  editorHostRef,
  filename,
  isDirty,
  isPlaying,
  history,
  onEvaluate,
  onStop,
  onUndo,
  onRedo,
}: EditorPaneProps) {
  return (
    <section className="ns-editor-pane">
      <div className="ns-tabbar">
        <div className="ns-tab">
          <FileCode2 size={14} color="#00f5d4" />
          <span>{filename}</span>
          {isDirty && <span className="ns-dirty-dot" title="Unsaved / un-evaluated edits" />}
          {isPlaying && <span className="ns-playing-pill">LIVE</span>}
        </div>

        <div className="ns-tab-actions">
          <button
            type="button"
            className="ns-btn"
            disabled={!history.canUndo}
            onClick={onUndo}
            title={history.undoLabel ? `Undo: ${history.undoLabel}` : 'Nothing to undo'}
          >
            <Undo2 size={12} />
          </button>
          <button
            type="button"
            className="ns-btn"
            disabled={!history.canRedo}
            onClick={onRedo}
            title={history.redoLabel ? `Redo: ${history.redoLabel}` : 'Nothing to redo'}
          >
            <Redo2 size={12} />
          </button>
          <button
            type="button"
            className="ns-btn ns-btn-play"
            onClick={onEvaluate}
            title="Evaluate Pattern (Ctrl+Enter)"
          >
            <Play size={12} />
            Eval
          </button>
          <button
            type="button"
            className="ns-btn ns-btn-stop"
            onClick={onStop}
            title="Stop (Ctrl+.)"
          >
            <Square size={11} />
            Hush
          </button>
        </div>
      </div>

      <div ref={editorHostRef} className="ns-codemirror-host" />
    </section>
  );
}
