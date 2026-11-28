/**
 * Single source of truth for secret detection.
 * Used by the write path (memory_log, proposals), health-check and git push guard.
 *
 * Patterns are intentionally conservative: a false positive costs one rejected
 * note, a false negative costs a leaked credential.
 */
export const SECRET_PATTERNS = [
  {
    code: 'private-key',
    severity: 'error',
    label: 'private key block',
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  },
  {
    code: 'aws-access-key',
    severity: 'error',
    label: 'AWS access key',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
  },
  {
    code: 'github-token',
    severity: 'error',
    label: 'GitHub token',
    regex: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  },
  {
    code: 'slack-token',
    severity: 'error',
    label: 'Slack token',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  },
  {
    code: 'iban-tr',
    severity: 'error',
    label: 'Turkish IBAN',
    regex: /\bTR\d{24}\b/,
  },
  {
    code: 'connection-string',
    severity: 'error',
    label: 'connection string with credentials',
    regex: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@/i,
  },
  {
    code: 'password-assignment',
    severity: 'warning',
    label: 'password-like assignment',
    regex: /\b(password|passwd|pwd)\s*[:=]\s*(?!\*{3,}|<|\.{3})\S{3,}/i,
  },
];

/**
 * Runs every pattern once against the text.
 * @param {string} text
 * @returns {{code: string, severity: string, label: string, preview: string}[]}
 */
export function findSecretPatterns(text) {
  const findings = [];
  if (typeof text !== 'string' || text.length === 0) {
    return findings;
  }

  for (const pattern of SECRET_PATTERNS) {
    const match = pattern.regex.exec(text);
    if (!match) {
      continue;
    }
    findings.push({
      code: pattern.code,
      severity: pattern.severity,
      label: pattern.label,
      preview: redact(match[0]),
    });
  }

  return findings;
}

/** Keeps the first characters so the user can tell what matched, never the whole value. */
export function redact(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return '***';
  }
  if (value.length <= 6) {
    return '***';
  }
  return `${value.slice(0, 4)}***`;
}
