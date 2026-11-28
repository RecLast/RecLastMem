import { findSecretPatterns } from '../shared/secret-patterns.js';

export class SecretDetectedError extends Error {
  constructor(findings, context) {
    const codes = findings.map((finding) => finding.code).join(', ');
    super(`secret-like content detected${context ? ` in ${context}` : ''}: ${codes}`);
    this.name = 'SecretDetectedError';
    this.code = 'secret-detected';
    this.findings = findings;
  }
}

/**
 * Returns findings without the raw secret value.
 * @param {string} text
 */
export function findSecrets(text) {
  return findSecretPatterns(text);
}

/** Throws SecretDetectedError when the text contains a blocking pattern. */
export function assertNoSecrets(text, context) {
  const findings = findSecrets(text);
  if (findings.some((finding) => finding.severity === 'error')) {
    throw new SecretDetectedError(findings, context);
  }
  return findings;
}

/**
 * Blocks secrets and also soft warnings, for inputs that must stay clean
 * (for example git push before upload).
 */
export function assertClean(text, context) {
  const findings = findSecrets(text);
  if (findings.length > 0) {
    throw new SecretDetectedError(findings, context);
  }
  return findings;
}
