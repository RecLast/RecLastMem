import { CodeBlock, Section } from './ui.jsx';

const TOOLS = [
  ['memory_index', 'memoryIndex'],
  ['memory_list', 'memoryList'],
  ['memory_read', 'memoryRead'],
  ['memory_search', 'memorySearch'],
  ['memory_log', 'memoryLog'],
  ['memory_inbox_pending', 'memoryPending'],
  ['memory_read_batch', 'memoryBatch'],
  ['memory_propose', 'memoryPropose'],
  ['import_list', 'importList'],
  ['import_read_manifest', 'importReadManifest'],
  ['board_add', 'boardAdd'],
  ['board_list', 'boardList'],
  ['board_update', 'boardUpdate'],
  ['routine_add', 'routineAdd'],
  ['routine_list', 'routineList'],
  ['routine_update', 'routineUpdate'],
  ['calendar_list', 'calendarList'],
  ['quick_note_add', 'quickNoteAdd'],
  ['quick_note_list', 'quickNoteList'],
  ['data_list', 'dataList'],
  ['data_schema', 'dataSchema'],
  ['data_query', 'dataQuery'],
  ['data_propose', 'dataPropose'],
  ['project_scan', 'projectScan'],
  ['graph_summary', 'graphSummary'],
];

const MODEL_ROWS = ['Inbox', 'Distill', 'Canonical', 'Data'];
const START_STEPS = ['1', '2', '3'];
const RECIPES = ['Project', 'Note', 'Task', 'Distill', 'Permanent', 'Import'];
const FAQ = ['1', '2', '3', '4', '5', '6', '7', '8'];
const TROUBLES = ['Service', 'Client', 'Tools', 'Graphify', 'Data', 'Locked'];
const TOKEN_STEPS = ['1', '2', '3', '4'];
const NETWORK_ROWS = ['Memory', 'Agents', 'Github', 'Graphify'];

export default function Help({ t }) {
  return (
    <div className="space-y-4">
      <div className="card">
        <Section title={t('help.title')} description={t('help.intro')}>
          <div className="grid gap-2 sm:grid-cols-3">
            {START_STEPS.map((step) => (
              <div
                key={step}
                className="rounded-lg border p-3"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="text-[12px] font-semibold">{t(`help.start${step}Title`)}</div>
                <p className="muted mt-1 text-[11.5px] leading-relaxed">
                  {t(`help.start${step}Body`)}
                </p>
              </div>
            ))}
          </div>
        </Section>
      </div>

      <div className="card">
        <Section title={t('help.flowTitle')} description={t('help.flowDesc')}>
          <ul className="muted list-disc space-y-1 pl-5 text-[11.5px] leading-relaxed">
            <li>{t('help.flowToday')}</li>
            <li>{t('help.flowQuick')}</li>
            <li>{t('help.flowCanvas')}</li>
            <li>{t('help.flowMap')}</li>
            <li>{t('help.flowGithub')}</li>
            <li>{t('help.flowAgents')}</li>
          </ul>
        </Section>
      </div>

      <div className="card">
        <Section title={t('help.githubTitle')} description={t('help.githubDesc')}>
          <ol className="muted list-decimal space-y-1 pl-5 text-[11.5px] leading-relaxed">
            {TOKEN_STEPS.map((step) => (
              <li key={step}>{t(`help.githubStep${step}`)}</li>
            ))}
          </ol>
          <p className="field-hint mt-2">{t('help.githubPermissions')}</p>
          <a
            className="btn btn-ghost mt-2 inline-flex"
            href="https://github.com/settings/personal-access-tokens/new"
            target="_blank"
            rel="noreferrer"
          >
            {t('help.githubTokenLink')}
          </a>
        </Section>
      </div>

      <div className="card">
        <Section title={t('help.networkTitle')} description={t('help.networkDesc')}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="muted border-b" style={{ borderColor: 'var(--border)' }}>
                  <th className="py-2 pr-3 font-medium">{t('help.networkArea')}</th>
                  <th className="py-2 font-medium">{t('help.networkNeeds')}</th>
                </tr>
              </thead>
              <tbody>
                {NETWORK_ROWS.map((row) => (
                  <tr key={row} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                    <td className="py-2 pr-3 font-medium">{t(`help.network${row}`)}</td>
                    <td className="muted py-2">{t(`help.network${row}Body`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="field-hint mt-2">{t('help.networkPrivacy')}</p>
        </Section>
      </div>

      <div className="card">
        <Section title={t('help.modelTitle')} description={t('help.modelDesc')}>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="muted border-b" style={{ borderColor: 'var(--border)' }}>
                  <th className="py-2 pr-3 font-medium">{t('help.modelWhen')}</th>
                  <th className="py-2 pr-3 font-medium">{t('help.modelWhere')}</th>
                  <th className="py-2 font-medium">{t('help.modelLifetime')}</th>
                </tr>
              </thead>
              <tbody>
                {MODEL_ROWS.map((row) => (
                  <tr key={row} className="border-b last:border-0" style={{ borderColor: 'var(--border)' }}>
                    <td className="py-2 pr-3 font-medium">{t(`help.model${row}`)}</td>
                    <td className="py-2 pr-3">
                      <code className="font-mono text-[11px]">{t(`help.model${row}Where`)}</code>
                    </td>
                    <td className="muted py-2">{t(`help.model${row}Lifetime`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      </div>

      <div className="card">
        <Section title={t('help.toolsTitle')} description={t('help.toolsDesc')}>
          <div className="grid gap-3 lg:grid-cols-2">
            {TOOLS.map(([name, key]) => (
              <div
                key={name}
                className="rounded-lg border p-3"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="flex flex-wrap items-baseline gap-2">
                  <code className="font-mono text-[11.5px]" style={{ color: 'var(--accent)' }}>
                    {name}
                  </code>
                  <span className="muted text-[11.5px]">{t(`help.tools.${key}.body`)}</span>
                </div>
                <div className="mt-2">
                  <div className="field-label mb-1">{t('help.example')}</div>
                  <CodeBlock
                    code={t(`help.tools.${key}.example`)}
                    label={t('common.copy')}
                    copiedLabel={t('common.copied')}
                  />
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>

      <div className="card">
        <Section title={t('help.recipesTitle')} description={t('help.recipesDesc')}>
          <div className="space-y-3">
            {RECIPES.map((key) => (
              <div
                key={key}
                className="rounded-lg border p-3"
                style={{ borderColor: 'var(--border)' }}
              >
                <div className="text-[12.5px] font-medium">{t(`help.recipe${key}Title`)}</div>
                <p className="muted mt-1 text-[11.5px] leading-relaxed">
                  {t(`help.recipe${key}Body`)}
                </p>
                <div className="mt-2">
                  <CodeBlock
                    code={t(`help.recipe${key}Example`)}
                    label={t('common.copy')}
                    copiedLabel={t('common.copied')}
                  />
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>

      <div className="card">
        <Section title={t('help.faqTitle')}>
          <div className="space-y-2 text-[12px]">
            {FAQ.map((index) => (
              <div key={index}>
                <p className="font-medium">{t(`help.faq${index}q`)}</p>
                <p className="muted leading-relaxed">{t(`help.faq${index}a`)}</p>
              </div>
            ))}
          </div>
        </Section>
      </div>

      <div className="card">
        <Section title={t('help.troubleTitle')}>
          <div className="space-y-2 text-[12px]">
            {TROUBLES.map((key) => (
              <div key={key}>
                <p className="font-medium">{t(`help.trouble${key}Title`)}</p>
                <p className="muted leading-relaxed">{t(`help.trouble${key}Body`)}</p>
              </div>
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}
