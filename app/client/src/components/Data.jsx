import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { EmptyState, Section, confirmAction } from './ui.jsx';

const PAGE_SIZE = 100;

function formatBytes(bytes) {
  const value = Number(bytes ?? 0);
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

export default function Data({ t, notify }) {
  const [datasets, setDatasets] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [schema, setSchema] = useState(null);
  const [page, setPage] = useState({ columns: [], rows: [], total: 0, offset: 0, limit: PAGE_SIZE });
  const [offset, setOffset] = useState(0);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState(null);
  const [sort, setSort] = useState({ column: null, dir: 'asc' });
  const [addOpen, setAddOpen] = useState(false);
  const [addValues, setAddValues] = useState({});
  const [deleted, setDeleted] = useState(null);
  const [proposals, setProposals] = useState([]);
  const fileRef = useRef(null);

  const refreshList = useCallback(async () => {
    const result = await api.dataList();
    setDatasets(result.datasets ?? []);
    return result.datasets ?? [];
  }, []);

  const refreshProposals = useCallback(async () => {
    const result = await api.dataProposals();
    setProposals(result.proposals ?? []);
  }, []);

  const loadRows = useCallback(
    async (id, nextOffset = 0, nextQuery = '') => {
      if (!id) {
        setPage({ columns: [], rows: [], total: 0, offset: 0, limit: PAGE_SIZE });
        setSchema(null);
        return;
      }
      const [info, rows] = await Promise.all([
        api.dataSchema(id),
        api.dataRows(id, { offset: nextOffset, limit: PAGE_SIZE, q: nextQuery }),
      ]);
      setSchema(info);
      setPage(rows);
      setOffset(rows.offset);
    },
    [],
  );

  useEffect(() => {
    Promise.all([refreshList(), refreshProposals()])
      .then(([list]) => {
        if (list.length > 0) {
          setActiveId((current) => current ?? list[0].id);
        }
      })
      .catch((error) => notify(error.message, 'error'));
  }, [refreshList, refreshProposals, notify]);

  useEffect(() => {
    if (!activeId) {
      return;
    }
    loadRows(activeId, 0, query).catch((error) => notify(error.message, 'error'));
    setDeleted(null);
    // The query is applied on submit, not on every keystroke.
  }, [activeId, loadRows, notify]);

  async function selectDataset(id) {
    setActiveId(id);
    setOffset(0);
    setQuery('');
    setEdit(null);
    setDeleted(null);
    try {
      await loadRows(id, 0, '');
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function runSearch(event) {
    event.preventDefault();
    try {
      await loadRows(activeId, 0, query);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function goTo(nextOffset) {
    try {
      await loadRows(activeId, Math.max(0, nextOffset), query);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    setBusy(true);
    try {
      const created = await api.dataUpload(file);
      await refreshList();
      await selectDataset(created.id);
      notify(t('data.uploadDone', { name: created.name }), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    if (!edit || !activeId) {
      return;
    }
    const originalIndex = page.rows.indexOf(edit.row);
    if (originalIndex === -1) {
      setEdit(null);
      return;
    }
    const current = edit.row[edit.columnIndex];
    const next = edit.value;
    setEdit(null);
    if (String(current ?? '') === String(next ?? '')) {
      return;
    }
    try {
      await api.dataUpdateRow(activeId, page.offset + originalIndex, {
        [page.columns[edit.columnIndex]]: next,
      });
      await loadRows(activeId, offset, query);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function addRow() {
    if (!activeId) {
      return;
    }
    setBusy(true);
    try {
      await api.dataAddRow(activeId, addValues);
      setAddOpen(false);
      setAddValues({});
      const total = page.total + 1;
      const nextOffset = Math.floor((total - 1) / PAGE_SIZE) * PAGE_SIZE;
      await loadRows(activeId, nextOffset, query);
      await refreshList();
      notify(t('common.saved'), 'ok');
    } catch (error) {
      notify(error.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function removeRow(row) {
    if (!(await confirmAction(t('data.deleteConfirm')))) {
      return;
    }
    const originalIndex = page.rows.indexOf(row);
    if (originalIndex === -1) {
      return;
    }
    try {
      await api.dataDeleteRow(activeId, page.offset + originalIndex);
      const nextOffset = page.rows.length === 1 && offset > 0 ? offset - PAGE_SIZE : offset;
      await loadRows(activeId, nextOffset, query);
      await refreshList();
      setDeleted(null);
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function toggleDeleted() {
    if (deleted) {
      setDeleted(null);
      return;
    }
    try {
      setDeleted(await api.dataDeleted(activeId));
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function restoreDeleted(index) {
    try {
      await api.dataRestoreRow(activeId, index);
      setDeleted(await api.dataDeleted(activeId));
      await loadRows(activeId, offset, query);
      await refreshList();
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function applyProposal(id) {
    try {
      await api.dataApplyProposal(id);
      notify(t('data.applyDone'), 'ok');
      await refreshProposals();
      if (activeId) {
        await loadRows(activeId, offset, query);
        await refreshList();
      }
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  async function discardProposal(id) {
    try {
      await api.dataDiscardProposal(id);
      notify(t('data.discardDone'), 'ok');
      await refreshProposals();
    } catch (error) {
      notify(error.message, 'error');
    }
  }

  const from = page.total === 0 ? 0 : page.offset + 1;
  const to = Math.min(page.offset + page.rows.length, page.total);
  const readOnly = schema?.meta?.readOnly === true;
  const sortIndex = sort.column ? page.columns.indexOf(sort.column) : -1;
  const displayRows =
    sortIndex === -1
      ? page.rows
      : [...page.rows].sort((left, right) => {
          const a = left[sortIndex] ?? '';
          const b = right[sortIndex] ?? '';
          const numericA = Number(a);
          const numericB = Number(b);
          const comparison =
            !Number.isNaN(numericA) && !Number.isNaN(numericB)
              ? numericA - numericB
              : String(a).localeCompare(String(b));
          return sort.dir === 'asc' ? comparison : -comparison;
        });

  return (
    <div className="space-y-4">
      <div className="card">
        <Section
          title={t('data.title')}
          description={t('data.intro')}
          actions={
            <>
              <input
                ref={fileRef}
                type="file"
                accept=".csv,.json,.jsonl"
                className="hidden"
                onChange={upload}
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
              >
                {busy ? t('data.uploading') : t('data.upload')}
              </button>
            </>
          }
        >
          {datasets.length === 0 ? (
            <p className="muted text-[12px]">{t('data.noDatasets')}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {datasets.map((dataset) => (
                <button
                  key={dataset.id}
                  type="button"
                  className={`btn ${dataset.id === activeId ? 'btn-primary' : ''}`}
                  onClick={() => selectDataset(dataset.id)}
                >
                  {dataset.name}
                  <span className="muted text-[11px]">{dataset.rowCount}</span>
                </button>
              ))}
            </div>
          )}
        </Section>
      </div>

      {!activeId && <EmptyState>{t('data.empty')}</EmptyState>}

      {activeId && schema && (
        <div className="card">
          <div className="flex flex-wrap items-center gap-2 border-b px-5 py-3" style={{ borderColor: 'var(--border)' }}>
            <div className="min-w-0">
              <h3 className="section-title">{schema.meta.name}</h3>
              <div className="muted mt-0.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                <span>{schema.meta.format.toUpperCase()}</span>
                <span>{t('data.infoRows', { count: schema.rowCount })}</span>
                <span>{t('data.infoEncoding', { value: schema.meta.encoding })}</span>
                {schema.meta.format === 'csv' && (
                  <span>{t('data.infoDelimiter', { value: schema.meta.delimiter })}</span>
                )}
                <span>{formatBytes(schema.bytes)}</span>
                {schema.largeJson && (
                  <span style={{ color: 'var(--warn)' }}>{t('data.largeJson')}</span>
                )}
                {schema.warnings?.length > 0 && (
                  <span style={{ color: 'var(--warn)' }}>
                    {t('data.rowWarnings', { count: schema.warnings.length })}
                  </span>
                )}
                {readOnly && <span style={{ color: 'var(--warn)' }}>{t('data.readOnly')}</span>}
              </div>
            </div>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <form onSubmit={runSearch} className="flex items-center gap-2">
                <input
                  className="input h-8 w-[180px]"
                  placeholder={t('data.searchPlaceholder')}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
                <button type="submit" className="btn">
                  {t('common.search')}
                </button>
              </form>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setAddValues({});
                  setAddOpen(true);
                }}
                disabled={readOnly}
              >
                {t('data.addRow')}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => api.openFolder('data')}>
                {t('data.openFolder')}
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="muted border-b" style={{ borderColor: 'var(--border)' }}>
                  <th className="w-10 px-3 py-2 font-medium">#</th>
                  {page.columns.map((column) => (
                    <th key={column} className="whitespace-nowrap px-3 py-2 font-medium">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 hover:text-[var(--text)]"
                        onClick={() =>
                          setSort((current) => ({
                            column,
                            dir: current.column === column && current.dir === 'asc' ? 'desc' : 'asc',
                          }))
                        }
                      >
                        {column}
                        {sort.column === column && (
                          <span className="text-[9px]">{sort.dir === 'asc' ? '▲' : '▼'}</span>
                        )}
                      </button>
                    </th>
                  ))}
                  <th className="w-16 px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {displayRows.map((row, rowIndex) => (
                  <tr key={`${page.offset}-${rowIndex}`} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                    <td className="muted px-3 py-1.5 font-mono text-[10.5px]">
                      {page.offset + page.rows.indexOf(row) + 1}
                    </td>
                    {row.map((cell, columnIndex) => {
                      const editing = edit && edit.row === row && edit.columnIndex === columnIndex;
                      return (
                        <td key={columnIndex} className="px-1 py-1 align-top">
                          {editing ? (
                            <input
                              className="input h-7 min-w-[90px] px-2 py-0 text-[11.5px]"
                              value={edit.value}
                              autoFocus
                              onChange={(event) => setEdit({ ...edit, value: event.target.value })}
                              onBlur={saveEdit}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  saveEdit();
                                } else if (event.key === 'Escape') {
                                  setEdit(null);
                                }
                              }}
                            />
                          ) : (
                            <button
                              type="button"
                              className="block w-full max-w-[340px] truncate rounded px-2 py-1 text-left hover:bg-[var(--panel-2)]"
                              title={cell}
                              onDoubleClick={() => {
                                if (!readOnly) {
                                  setEdit({ row, columnIndex, value: cell });
                                }
                              }}
                            >
                              {cell}
                            </button>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-3 py-1.5 text-right">
                      <button
                        type="button"
                        className="btn btn-ghost h-7 text-[11px]"
                        onClick={() => removeRow(row)}
                        disabled={readOnly}
                      >
                        {t('common.delete')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t px-5 py-2 text-[11.5px]" style={{ borderColor: 'var(--border)' }}>
            <span className="muted">
              {t('data.pageInfo', { from, to, total: page.total })}
            </span>
            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                className="btn h-7 text-[11px]"
                onClick={() => goTo(offset - PAGE_SIZE)}
                disabled={offset === 0}
              >
                {t('data.prev')}
              </button>
              <button
                type="button"
                className="btn h-7 text-[11px]"
                onClick={() => goTo(offset + PAGE_SIZE)}
                disabled={to >= page.total}
              >
                {t('data.next')}
              </button>
            </div>
          </div>

          <div className="border-t px-5 py-2 text-[11.5px]" style={{ borderColor: 'var(--border)' }}>
            <button type="button" className="btn btn-ghost h-7 text-[11px]" onClick={toggleDeleted}>
              {deleted ? t('data.hideDeleted') : t('data.showDeleted')}
            </button>
            {deleted && (
              <div className="mt-2 space-y-1">
                {deleted.rows.length === 0 && <p className="muted">{t('data.deletedEmpty')}</p>}
                {deleted.rows.map((entry) => (
                  <div key={entry.index} className="flex flex-wrap items-center gap-2 rounded border px-2 py-1" style={{ borderColor: 'var(--border)' }}>
                    <span className="muted font-mono text-[10.5px]">{entry.deletedAt}</span>
                    <span className="truncate">{entry.values.join(' · ')}</span>
                    <button
                      type="button"
                      className="btn btn-ghost ml-auto h-6 text-[10.5px]"
                      onClick={() => restoreDeleted(entry.index)}
                    >
                      {t('data.restore')}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <div className="card">
        <Section title={t('data.proposalsTitle')} description={t('data.proposalsHint')}>
          {proposals.length === 0 ? (
            <p className="muted text-[12px]">{t('data.proposalsEmpty')}</p>
          ) : (
            <div className="space-y-2">
              {proposals.map((proposal) => (
                <div key={proposal.id} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-[12px]" style={{ borderColor: 'var(--border)' }}>
                  <code className="font-mono text-[11px]">{proposal.dataset}</code>
                  <span className="muted">
                    {t('data.proposalMeta', {
                      operations: proposal.operations,
                      agent: proposal.agent,
                    })}
                  </span>
                  {proposal.reason && <span className="truncate">{proposal.reason}</span>}
                  <div className="ml-auto flex gap-1">
                    <button type="button" className="btn btn-primary h-7 text-[11px]" onClick={() => applyProposal(proposal.id)}>
                      {t('common.apply')}
                    </button>
                    <button type="button" className="btn btn-ghost h-7 text-[11px]" onClick={() => discardProposal(proposal.id)}>
                      {t('common.dismiss')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      </div>

      {addOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4" onClick={() => setAddOpen(false)}>
          <div className="card max-h-[80vh] w-full max-w-lg overflow-y-auto p-4" onClick={(event) => event.stopPropagation()}>
            <h3 className="section-title">{t('data.addTitle')}</h3>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {page.columns.map((column) => (
                <label key={column} className="field">
                  <span className="field-label">{column}</span>
                  <input
                    className="input"
                    value={addValues[column] ?? ''}
                    onChange={(event) => setAddValues({ ...addValues, [column]: event.target.value })}
                  />
                </label>
              ))}
            </div>
            <div className="mt-4 flex gap-2">
              <button type="button" className="btn btn-primary" onClick={addRow} disabled={busy}>
                {t('common.save')}
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setAddOpen(false)}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
