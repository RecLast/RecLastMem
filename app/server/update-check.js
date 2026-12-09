import { atomicWrite, readIfExists } from './atomic.js';
import { parseJson } from './json.js';

const DEFAULT_REPO = 'RecLast/RecLastMem';
const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;

export function compareVersions(a, b) {
  const parse = (value) =>
    String(value ?? '')
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) {
      return diff > 0 ? 1 : -1;
    }
  }
  return 0;
}

/**
 * Checks GitHub Releases for a newer version. Read-only, no token needed for a
 * public repository, and cached for six hours so the dashboard stays cheap.
 */
export function createUpdateChecker({
  repo = process.env.RECLASTMEM_UPDATE_REPO ?? DEFAULT_REPO,
  currentVersion,
  cacheFile,
  ttlMs = DEFAULT_TTL_MS,
  fetchImpl = fetch,
  now = () => new Date(),
  logger,
}) {
  async function readCache() {
    if (!cacheFile) {
      return null;
    }
    const raw = await readIfExists(cacheFile);
    if (!raw) {
      return null;
    }
    try {
      return parseJson(raw, cacheFile);
    } catch {
      return null;
    }
  }

  return {
    async check({ force = false } = {}) {
      const cached = await readCache();
      const fresh =
        cached &&
        !force &&
        cached.current === currentVersion &&
        now().getTime() - new Date(cached.checkedAt).getTime() < ttlMs;

      if (fresh) {
        return { ...cached, cached: true };
      }

      try {
        const response = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
          headers: {
            accept: 'application/vnd.github+json',
            'user-agent': `RecLastMem/${currentVersion}`,
          },
        });

        if (response.status === 404) {
          const result = {
            enabled: true,
            current: currentVersion,
            latest: null,
            updateAvailable: false,
            checkedAt: now().toISOString(),
            reason: 'no-releases',
          };
          if (cacheFile) {
            await atomicWrite(cacheFile, `${JSON.stringify(result, null, 2)}\n`);
          }
          return result;
        }

        if (!response.ok) {
          return {
            enabled: true,
            current: currentVersion,
            latest: null,
            updateAvailable: false,
            error: `github-http-${response.status}`,
          };
        }

        const release = await response.json();
        const latest = String(release.tag_name ?? '').replace(/^v/i, '');
        const assets = Array.isArray(release.assets)
          ? release.assets.map((asset) => ({
              name: String(asset.name ?? ''),
              url: asset.browser_download_url ?? null,
              size: Number(asset.size ?? 0),
              digest: asset.digest ?? null,
            }))
          : [];
        const installer =
          assets.find((asset) => /^RecLastMem-Setup-.+\.exe$/i.test(asset.name)) ?? null;
        const checksums = assets.find((asset) => /^SHA256SUMS\.txt$/i.test(asset.name)) ?? null;
        const result = {
          enabled: true,
          current: currentVersion,
          latest: latest || null,
          updateAvailable: Boolean(latest) && compareVersions(latest, currentVersion) > 0,
          url: release.html_url ?? null,
          notes: String(release.body ?? '').slice(0, 4000),
          publishedAt: release.published_at ?? null,
          installer,
          checksums,
          checkedAt: now().toISOString(),
        };

        if (cacheFile) {
          await atomicWrite(cacheFile, `${JSON.stringify(result, null, 2)}\n`);
        }
        return result;
      } catch (error) {
        logger?.warn(`update check failed: ${error.message}`);
        return {
          enabled: true,
          current: currentVersion,
          latest: null,
          updateAvailable: false,
          error: error.message,
        };
      }
    },
  };
}
