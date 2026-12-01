import { useMemo, useState } from 'react';
import { BookOpen, Check, Copy, Music2, Search } from 'lucide-react';
import { searchDocs, type DocCategory } from '../strudel/docsIndex';
import { searchSounds, type SoundCategory } from '../strudel/soundIndex';

interface SoundsDocsPanelProps {
  loadedSoundCount: number;
  onCopySnippet?: (snippet: string, label: string) => void;
}

const SOUND_CATEGORIES: Array<{ id: SoundCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'synths', label: 'Synths' },
  { id: 'banks', label: 'Banks' },
  { id: 'drums', label: 'Drums' },
  { id: 'instruments', label: 'GM' },
  { id: 'samples', label: 'Samples' },
];

const DOC_CATEGORIES: Array<{ id: DocCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'mini-notation', label: 'Mini' },
  { id: 'functions', label: 'Funcs' },
  { id: 'effects', label: 'FX' },
  { id: 'theory', label: 'Theory' },
  { id: 'examples', label: 'Recipes' },
];

export function SoundsDocsPanel({ loadedSoundCount, onCopySnippet }: SoundsDocsPanelProps) {
  const [subTab, setSubTab] = useState<'sounds' | 'docs'>('sounds');
  const [soundQuery, setSoundQuery] = useState('');
  const [soundCategory, setSoundCategory] = useState<SoundCategory | 'all'>('all');
  const [docQuery, setDocQuery] = useState('');
  const [docCategory, setDocCategory] = useState<DocCategory | 'all'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const soundResult = useMemo(
    () => searchSounds({ query: soundQuery, category: soundCategory, limit: 40 }),
    // loadedSoundCount triggers refresh when async sample packs finish loading into soundMap
    [soundQuery, soundCategory, loadedSoundCount],
  );

  const docResult = useMemo(
    () => searchDocs({ query: docQuery, category: docCategory, limit: 20 }),
    [docQuery, docCategory],
  );

  const handleCopy = (id: string, text: string, label: string) => {
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1200);
    onCopySnippet?.(text, label);
  };

  return (
    <div className="ns-sd-panel">
      <div className="ns-sd-subtabs">
        <button
          type="button"
          className={`ns-sd-subtab ${subTab === 'sounds' ? 'is-active' : ''}`}
          onClick={() => setSubTab('sounds')}
        >
          <Music2 size={12} />
          Sounds ({soundResult.totalLoaded})
        </button>
        <button
          type="button"
          className={`ns-sd-subtab ${subTab === 'docs' ? 'is-active' : ''}`}
          onClick={() => setSubTab('docs')}
        >
          <BookOpen size={12} />
          Docs
        </button>
      </div>

      {subTab === 'sounds' ? (
        <div className="ns-sd-body">
          <div className="ns-sd-search-wrap">
            <Search size={13} className="ns-sd-search-icon" />
            <input
              type="search"
              value={soundQuery}
              onChange={(e) => setSoundQuery(e.target.value)}
              placeholder="Search synths, 909, piano..."
              className="ns-sd-search"
              aria-label="Search loaded sounds"
            />
          </div>

          <div className="ns-sd-pills">
            {SOUND_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`ns-sd-pill ${soundCategory === cat.id ? 'is-active' : ''}`}
                onClick={() => setSoundCategory(cat.id)}
              >
                {cat.label}
                {cat.id !== 'all' && ` ${soundResult.counts[cat.id]}`}
              </button>
            ))}
          </div>

          <div className="ns-sd-list">
            {soundResult.items.length === 0 ? (
              <div className="ns-file-meta" style={{ padding: 8 }}>
                No sounds matched "{soundQuery}".
              </div>
            ) : (
              soundResult.items.map((item) => {
                const copyId = `sound:${item.name}`;
                return (
                  <div key={copyId} className="ns-sd-card">
                    <div className="ns-sd-card-top">
                      <span className="ns-sd-name">{item.name}</span>
                      <span className="ns-sd-cat">{item.category}</span>
                    </div>
                    {item.pieces && item.pieces.length > 0 && (
                      <div className="ns-sd-meta">
                        {item.pieces.slice(0, 6).join(', ')}
                        {item.pieces.length > 6 ? ` +${item.pieces.length - 6}` : ''}
                      </div>
                    )}
                    {!item.pieces && item.variantCount !== undefined && (
                      <div className="ns-sd-meta">{item.variantCount} variants</div>
                    )}
                    <div className="ns-sd-code-row">
                      <code className="ns-sd-code">{item.usageHint}</code>
                      <button
                        type="button"
                        className="ns-icon-btn"
                        onClick={() => handleCopy(copyId, item.usageHint, item.name)}
                        title="Copy snippet"
                      >
                        {copiedId === copyId ? <Check size={12} color="#2ee59d" /> : <Copy size={12} />}
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="ns-sd-body">
          <div className="ns-sd-search-wrap">
            <Search size={13} className="ns-sd-search-icon" />
            <input
              type="search"
              value={docQuery}
              onChange={(e) => setDocQuery(e.target.value)}
              placeholder="Search lpf, reverb, euclid, scale..."
              className="ns-sd-search"
              aria-label="Search Strudel documentation"
            />
          </div>

          <div className="ns-sd-pills">
            {DOC_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                className={`ns-sd-pill ${docCategory === cat.id ? 'is-active' : ''}`}
                onClick={() => setDocCategory(cat.id)}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="ns-sd-list">
            {docResult.entries.length === 0 ? (
              <div className="ns-file-meta" style={{ padding: 8 }}>
                No documentation matched "{docQuery}".
              </div>
            ) : (
              docResult.entries.map((entry) => {
                const copyId = `doc:${entry.id}`;
                const primaryExample = entry.examples[0] ?? '';
                return (
                  <div key={entry.id} className="ns-sd-card">
                    <div className="ns-sd-card-top">
                      <span className="ns-sd-name">{entry.name}</span>
                      <span className="ns-sd-cat">{entry.category}</span>
                    </div>
                    {entry.signature && <div className="ns-sd-sig">{entry.signature}</div>}
                    <div className="ns-sd-summary">{entry.summary}</div>
                    {primaryExample && (
                      <div className="ns-sd-code-row">
                        <code className="ns-sd-code">{primaryExample}</code>
                        <button
                          type="button"
                          className="ns-icon-btn"
                          onClick={() => handleCopy(copyId, primaryExample, entry.name)}
                          title="Copy example"
                        >
                          {copiedId === copyId ? <Check size={12} color="#2ee59d" /> : <Copy size={12} />}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
