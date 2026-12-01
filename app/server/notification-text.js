const TEMPLATES = {
  en: {
    'routine-due': {
      title: 'Routine due',
      body: '{title} is due at {time}.',
    },
    'task-due': {
      title: 'Task due today',
      body: '{title} is due today.',
    },
    'task-overdue': {
      title: 'Overdue task',
      body: '{title} was due on {due}.',
    },
    system: {
      title: 'RecLastMem',
      body: '{message}',
    },
  },
  tr: {
    'routine-due': {
      title: 'Rutin zamanı',
      body: '{title} için saat {time}.',
    },
    'task-due': {
      title: 'Bugün vadeli görev',
      body: '{title} bugün yapılmalı.',
    },
    'task-overdue': {
      title: 'Gecikmiş görev',
      body: '{title} {due} tarihinde yapılmalıydı.',
    },
    system: {
      title: 'RecLastMem',
      body: '{message}',
    },
  },
};

function fill(template, params = {}) {
  return String(template).replace(/\{(\w+)\}/g, (match, name) =>
    params[name] === undefined ? match : String(params[name]),
  );
}

export function renderNotification(record, language = 'en') {
  const dictionary = TEMPLATES[language] ?? TEMPLATES.en;
  const template = dictionary[record.kind] ?? dictionary.system;
  return {
    title: fill(template.title, record.params),
    body: fill(template.body, record.params),
  };
}
