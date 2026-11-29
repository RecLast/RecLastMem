import { useEffect, useMemo, useState } from 'react';
import { renderMarkdown, splitFrontmatter } from '../lib/markdown.js';
import { EmptyState } from './ui.jsx';

export default function Editor({ file, dirty, onChange, onSave, t, busy }) {
  const [mode, setMode] = useState('preview');

  useEffect(() => {
    setMode('preview');
  }, [file?.path]);

  const parsed = useMemo(() => (file ? splitFrontmatter(file.content) : null), [file]);
  const html = useMemo(() => (parsed ? renderMarkdown(parsed.body) : ''), [parsed]);

  if (!file) {
    return <EmptyState>{t('editor.selectFile')}</EmptyState>;
  }

  const lines = file.content.split('\n').length;
  const meta = parsed?.meta;

  return (
    <div className="flex h-full flex-col">
      <div
        className="flex flex-wrap items-center gap-2 border-b px-4 py-2"
        style={{ borderColor: 'var(--border)' }}
      >
        <span className="truncate font-mono text-[12px]">{file.path}</span>
        <span className="badge">
          {lines} {t('common.lines')}
        </span>
        {dirty && (
          <span
            className="chip"
            style={{
              background: 'color-mix(in srgb, var(--warn) 14%, transparent)',
              color: 'var(--warn)',
            }}
          >
            {t('editor.unsaved')}
          </span>
        )}

        <div className="ml-auto flex items-center gap-1">
          <div
            className="flex items-center rounded-lg border p-0.5"
            style={{ borderColor: 'var(--border)' }}
          >
            <button
              type="button"
              className={`btn h-7 border-0 px-2.5 text-[12px] ${mode === 'preview' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setMode('preview')}
            >
              {t('common.preview')}
            </button>
            <button
              type="button"
              className={`btn h-7 border-0 px-2.5 text-[12px] ${mode === 'edit' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={() => setMode('edit')}
            >
              {t('common.edit')}
            </button>
          </div>
          <button
            type="button"
            className="btn btn-primary ml-1"
            onClick={onSave}
            disabled={!dirty || busy}
          >
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </div>
      </div>

      {mode === 'preview' ? (
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-8 py-7">
            {meta && (
              <div className="mb-6 flex flex-wrap items-center gap-1.5">
                {['type', 'owner', 'status', 'updated'].map((key) =>
                  meta[key] ? (
                    <span key={key} className="badge">
                      <span className="muted">{key}</span>
                      <span>{meta[key]}</span>
                    </span>
                  ) : null,
                )}
              </div>
            )}
            <article className="md" dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        </div>
      ) : (
        <textarea
          className="textarea flex-1 rounded-none border-0 p-6"
          style={{ minHeight: 0 }}
          value={file.content}
          spellCheck={false}
          autoFocus
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </div>
  );
}
