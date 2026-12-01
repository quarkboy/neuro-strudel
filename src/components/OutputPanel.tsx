import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import type { EvaluationDiagnostic } from '../strudel/diagnostics';
import type { StudioLogEntry } from '../strudel/engine';

export type OutputTab = 'output' | 'problems';

interface OutputPanelProps {
  logs: StudioLogEntry[];
  activeError: Error | undefined;
  diagnostic: EvaluationDiagnostic | null;
  warnings: string[];
  activeTab: OutputTab;
  isCollapsed: boolean;
  onTabChange: (tab: OutputTab) => void;
  onToggleCollapse: () => void;
  onClearLogs: () => void;
}

export function OutputPanel({
  logs,
  activeError,
  diagnostic,
  warnings,
  activeTab,
  isCollapsed,
  onTabChange,
  onToggleCollapse,
  onClearLogs,
}: OutputPanelProps) {
  const hasError = Boolean(diagnostic || activeError);
  const problemCount = (hasError ? 1 : 0) + warnings.length;

  return (
    <section className={`ns-output-panel ${isCollapsed ? 'is-collapsed' : ''}`}>
      <div className="ns-output-header">
        <div className="ns-output-tabs">
          <button
            type="button"
            className={`ns-output-tab ${activeTab === 'output' ? 'is-active' : ''}`}
            onClick={() => {
              onTabChange('output');
              if (isCollapsed) onToggleCollapse();
            }}
          >
            Output
          </button>
          <button
            type="button"
            className={`ns-output-tab ${activeTab === 'problems' ? 'is-active' : ''}`}
            onClick={() => {
              onTabChange('problems');
              if (isCollapsed) onToggleCollapse();
            }}
          >
            Problems
            {problemCount > 0 && <span className="ns-badge-count">{problemCount}</span>}
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {!isCollapsed && activeTab === 'output' && (
            <button type="button" className="ns-icon-btn" onClick={onClearLogs} title="Clear Output">
              <Trash2 size={14} />
            </button>
          )}
          <button
            type="button"
            className="ns-icon-btn"
            onClick={onToggleCollapse}
            title={isCollapsed ? 'Expand Panel' : 'Collapse Panel'}
          >
            {isCollapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
        </div>
      </div>

      {!isCollapsed && (
        <div className="ns-output-body">
          {activeTab === 'output' ? (
            logs.length === 0 ? (
              <div style={{ color: 'var(--ns-text-muted)' }}>No log output yet.</div>
            ) : (
              logs.map((entry) => (
                <div key={entry.id} className={`ns-log-line is-${entry.level}`}>
                  <span className="ns-log-time">{entry.timestamp}</span>
                  <span className="ns-log-source">[{entry.source}]</span>
                  <span className="ns-log-msg">{entry.message}</span>
                </div>
              ))
            )
          ) : (
            <>
              {diagnostic ? (
                <div className="ns-problem-card">
                  <div className="ns-problem-header">
                    <span className="ns-problem-kind">{diagnostic.kind}</span>
                    {diagnostic.line && (
                      <span className="ns-problem-loc">
                        Line {diagnostic.line}
                        {diagnostic.column ? `, Col ${diagnostic.column}` : ''}
                      </span>
                    )}
                  </div>
                  <div>{diagnostic.message}</div>
                  {diagnostic.snippet && <pre className="ns-problem-snippet">{diagnostic.snippet}</pre>}
                  {diagnostic.hints.length > 0 && (
                    <ul className="ns-problem-hints">
                      {diagnostic.hints.map((hint, idx) => (
                        <li key={idx}>{hint}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : activeError ? (
                <div className="ns-problem-card">
                  <strong>Evaluation Error:</strong> {activeError.message || String(activeError)}
                </div>
              ) : null}

              {warnings.map((warn, idx) => (
                <div key={idx} className="ns-warning-card">
                  <strong>Warning:</strong> {warn}
                </div>
              ))}

              {!hasError && warnings.length === 0 && (
                <div style={{ color: 'var(--ns-text-muted)' }}>No problems detected in active pattern.</div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
