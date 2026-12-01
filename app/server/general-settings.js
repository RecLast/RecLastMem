import path from 'node:path';
import { atomicWrite, readIfExists } from './atomic.js';
import { parseJson } from './json.js';

export const LANGUAGES = ['en', 'tr'];
export const THEMES = ['dark', 'light'];
export const DEFAULT_GENERAL = { language: 'en', theme: 'dark', alerts: 'popup' };
export const ALERT_STYLES = ['popup', 'toast'];

export class GeneralSettingsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GeneralSettingsError';
    this.code = 'invalid-general-settings';
  }
}

export function validateGeneral(patch) {
  const next = {};
  if (patch.language !== undefined) {
    if (!LANGUAGES.includes(patch.language)) {
      throw new GeneralSettingsError(`language must be one of ${LANGUAGES.join(', ')}`);
    }
    next.language = patch.language;
  }
  if (patch.theme !== undefined) {
    if (!THEMES.includes(patch.theme)) {
      throw new GeneralSettingsError(`theme must be one of ${THEMES.join(', ')}`);
    }
    next.theme = patch.theme;
  }
  if (patch.alerts !== undefined) {
    if (!ALERT_STYLES.includes(patch.alerts)) {
      throw new GeneralSettingsError(`alerts must be one of ${ALERT_STYLES.join(', ')}`);
    }
    next.alerts = patch.alerts;
  }
  return next;
}

function settingsFile(memoryRoot) {
  return path.join(memoryRoot, 'system', 'settings.json');
}

async function readSettings(memoryRoot) {
  const raw = await readIfExists(settingsFile(memoryRoot));
  if (raw === null) {
    return null;
  }
  return parseJson(raw, 'settings.json');
}

async function writeSettings(memoryRoot, settings) {
  await atomicWrite(settingsFile(memoryRoot), `${JSON.stringify(settings, null, 2)}\n`);
}

/**
 * Language and theme live in system/settings.json only. Machine config values
 * from older versions are migrated once and then removed from config.json.
 */
export async function ensureGeneralSettings({ memoryRoot, config, saveConfig, logger }) {
  const settings = (await readSettings(memoryRoot)) ?? {};
  const current = settings.general ?? {};

  const migrated = {
    language: LANGUAGES.includes(current.language)
      ? current.language
      : LANGUAGES.includes(config.language)
        ? config.language
        : DEFAULT_GENERAL.language,
    theme: THEMES.includes(current.theme)
      ? current.theme
      : THEMES.includes(config.theme)
        ? config.theme
        : DEFAULT_GENERAL.theme,
    alerts: ALERT_STYLES.includes(current.alerts) ? current.alerts : DEFAULT_GENERAL.alerts,
  };

  const changed =
    current.language !== migrated.language ||
    current.theme !== migrated.theme ||
    current.alerts !== migrated.alerts;

  if (changed) {
    await writeSettings(memoryRoot, { ...settings, general: { ...current, ...migrated } });
    logger?.info(`general settings normalised: ${migrated.language}/${migrated.theme}`);
  }

  if (config.language !== undefined || config.theme !== undefined) {
    const { language: _language, theme: _theme, ...rest } = config;
    saveConfig(rest);
    logger?.info('general settings: removed language/theme from config.json');
  }

  return { ...settings, general: { ...current, ...migrated } };
}

/** Applies a single-field update (used by the header toggles). */
export async function updateGeneralSettings({ memoryRoot, patch }) {
  const next = validateGeneral(patch);
  const settings = (await readSettings(memoryRoot)) ?? {};
  const general = { ...DEFAULT_GENERAL, ...(settings.general ?? {}), ...next };
  const updated = { ...settings, general };
  await writeSettings(memoryRoot, updated);
  return updated;
}
