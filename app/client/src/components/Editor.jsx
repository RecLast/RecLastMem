import { useEffect, useState } from 'react';
import { renderMarkdown } from '../lib/markdown.js';

export default function Editor({ file, dirty, onChange, onSave, t }) {
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    setPreview(false);
  }, [file?.path]);

  if (!file) {
    return (
      <div className="muted flex h-full items-center justify-center text-sm">
        {t('memory')} — select a file
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--border)' }}>
        <span className="truncate font-mono text-xs">{file.path}</span>
        {dirty && (
          <span className="badge" style={{ color: 'var(--warn)', borderColor: 'var(--warn)' }}>
            {t('unsaved')}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          <button type="button" className="btn" onClick={() => setPreview((value) => !value)}>
            {preview ? 'Edit' : 'Preview'}
          </button>
          <button type="button" className="btn btn-primary" onClick={onSave} disabled={!dirty}>
            {t('save')}
          </button>
        </div>
      </div>

      {preview ? (
        <div
          className="md overflow-auto p-5 text-sm"
          dangerouslySetInnerHTML={{ __html: renderMarkdown(file.content) }}
        />
      ) : (
        <textarea
          className="textarea h-full flex-1 rounded-none border-0 p-4"
          value={file.content}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </div>
  );
}
