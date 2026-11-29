import crypto from 'node:crypto';

export const TOKEN_SECRET_NAME = 'api.token';

export function generateToken() {
  return crypto.randomBytes(24).toString('hex');
}

/** Constant-time comparison; false for any type or length mismatch. */
export function tokensMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || expected.length === 0) {
    return false;
  }
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

/**
 * Resolves the API token from the encrypted secret store.
 *
 * Migration: a legacy plain-text `apiToken` in config.json is moved into the
 * secret store and removed from the config. The config is rewritten only when
 * the migration actually happens.
 *
 * Without a working secret store (non-Windows), the token falls back to the
 * machine config. The storage mode is returned so the caller can warn.
 */
export async function ensureApiToken({ credentials, config, saveConfig, logger }) {
  if (credentials) {
    const stored = await credentials.get(TOKEN_SECRET_NAME);
    if (stored) {
      if (config.apiToken !== undefined) {
        const { apiToken: _legacy, ...rest } = config;
        saveConfig(rest);
        logger?.info('api token: removed legacy plain-text token from config');
      }
      return { token: stored, storage: 'secret-store' };
    }

    const token = typeof config.apiToken === 'string' && config.apiToken.length >= 16
      ? config.apiToken
      : generateToken();
    await credentials.set(TOKEN_SECRET_NAME, token);
    if (config.apiToken !== undefined) {
      const { apiToken: _legacy, ...rest } = config;
      saveConfig(rest);
      logger?.info('api token: migrated from config to the secret store');
    }
    return { token, storage: 'secret-store' };
  }

  logger?.warn('api token: secret store unavailable; token kept in config.json');
  if (typeof config.apiToken === 'string' && config.apiToken.length >= 16) {
    return { token: config.apiToken, storage: 'config' };
  }
  const token = generateToken();
  saveConfig({ ...config, apiToken: token });
  return { token, storage: 'config' };
}
