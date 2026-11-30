import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { checkForUpdate, isNewer } = require('../electron/update.cjs');

const fakeFetch = (body, ok = true) => async () => ({ ok, json: async () => body });

test('compara versões número a número', () => {
  assert.equal(isNewer('0.2.0', '0.1.1'), true);
  assert.equal(isNewer('v0.10.0', '0.9.9'), true);
  assert.equal(isNewer('1.0.0', '0.99.99'), true);
  assert.equal(isNewer('0.1.1', '0.1.1'), false);
  assert.equal(isNewer('0.1.0', '0.1.1'), false);
  assert.equal(isNewer('lixo', '0.1.1'), false);
});

test('avisa quando o GitHub tem versão mais nova', async () => {
  const release = { tag_name: 'v0.2.0', html_url: 'https://github.com/gabriellaRezende/PlanNote/releases/tag/v0.2.0' };
  assert.deepEqual(await checkForUpdate('0.1.1', fakeFetch(release)), { version: '0.2.0', url: release.html_url });
});

test('não avisa quando já está na última, nem para rascunho ou pré-lançamento', async () => {
  assert.equal(await checkForUpdate('0.2.0', fakeFetch({ tag_name: 'v0.2.0' })), null);
  assert.equal(await checkForUpdate('0.1.1', fakeFetch({ tag_name: 'v0.2.0', prerelease: true })), null);
  assert.equal(await checkForUpdate('0.1.1', fakeFetch({ tag_name: 'v0.2.0', draft: true })), null);
});

test('sem internet ou com erro do GitHub, fica quieto', async () => {
  assert.equal(await checkForUpdate('0.1.1', async () => { throw new Error('offline'); }), null);
  assert.equal(await checkForUpdate('0.1.1', fakeFetch({}, false)), null);
});

test('só aceita link da página de Releases do PlanNote', async () => {
  const res = await checkForUpdate('0.1.1', fakeFetch({ tag_name: 'v0.2.0', html_url: 'https://exemplo.com/virus' }));
  assert.equal(res.url, 'https://github.com/gabriellaRezende/PlanNote/releases/latest');
});
