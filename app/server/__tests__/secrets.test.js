import assert from 'node:assert/strict';
import test from 'node:test';
import { SecretDetectedError, assertClean, assertNoSecrets, findSecrets } from '../secrets.js';

const githubToken = `ghp_${'A'.repeat(36)}`;
const iban = `TR${'1'.repeat(24)}`;

test('detects a GitHub token', () => {
  const findings = findSecrets(`token: ${githubToken}`);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, 'github-token');
});

test('detects a Turkish IBAN', () => {
  const findings = findSecrets(`account ${iban}`);
  assert.equal(findings[0].code, 'iban-tr');
});

test('detects a private key block', () => {
  const marker = `${'-----BEGIN'} RSA PRIVATE KEY-----`;
  const findings = findSecrets(`${marker}\nabc`);
  assert.equal(findings[0].code, 'private-key');
});

test('detects credentials in a connection string', () => {
  const findings = findSecrets('postgres://admin:hunter2@db.local:5432/app');
  assert.equal(findings[0].code, 'connection-string');
});

test('clean text produces no findings', () => {
  assert.deepEqual(findSecrets('Use sessions for web auth.'), []);
});

test('findings never contain the raw secret', () => {
  const findings = findSecrets(`token: ${githubToken}`);
  assert.equal(JSON.stringify(findings).includes(githubToken), false);
});

test('assertNoSecrets throws on a blocking pattern', () => {
  assert.throws(() => assertNoSecrets(`token: ${githubToken}`, 'memory_log'), SecretDetectedError);
});

test('assertNoSecrets allows a soft warning', () => {
  assert.doesNotThrow(() => assertNoSecrets('password: correct horse battery'));
});

test('assertClean blocks warnings too', () => {
  assert.throws(() => assertClean('password: correct horse battery'), SecretDetectedError);
});
