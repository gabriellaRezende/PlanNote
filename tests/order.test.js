import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderPages, moveBefore } from '../src/lib/order.js';

const page = (id, title, createdAt, updatedAt = createdAt) => ({ id, title, createdAt, updatedAt });
const pages = [
  page('a', 'Contratos', '2026-01-01', '2026-03-01'),
  page('b', 'Áreas de risco', '2026-01-02', '2026-01-02'),
  page('c', '', '2026-01-03', '2026-02-01'),
  page('d', 'atos jurídicos', '2026-01-04', '2026-01-05'),
];
const ids = (list) => list.map((p) => p.id);

test('minha ordem sem nada salvo segue a data de criação (como antes)', () => {
  assert.deepEqual(ids(orderPages({ sort: 'manual', pages })), ['a', 'b', 'c', 'd']);
  assert.deepEqual(ids(orderPages({ pages })), ['a', 'b', 'c', 'd']);
});

test('minha ordem respeita a lista salva e põe folhas novas no fim', () => {
  const nb = { sort: 'manual', pageOrder: ['d', 'b', 'sumida'], pages };
  assert.deepEqual(ids(orderPages(nb)), ['d', 'b', 'a', 'c']);
});

test('alfabética ignora acentos e maiúsculas e deixa folha sem assunto no fim', () => {
  assert.deepEqual(ids(orderPages({ sort: 'alfabetica', pages })), ['b', 'd', 'a', 'c']);
});

test('última editada primeiro', () => {
  assert.deepEqual(ids(orderPages({ sort: 'editada', pages })), ['a', 'c', 'd', 'b']);
});

test('moveBefore coloca antes de outra folha ou no fim', () => {
  assert.deepEqual(moveBefore(['a', 'b', 'c', 'd'], 'd', 'b'), ['a', 'd', 'b', 'c']);
  assert.deepEqual(moveBefore(['a', 'b', 'c', 'd'], 'a', null), ['b', 'c', 'd', 'a']);
  assert.deepEqual(moveBefore(['a', 'b', 'c'], 'a', 'c'), ['b', 'a', 'c']);
  assert.deepEqual(moveBefore(['a', 'b'], 'x', 'b'), ['a', 'x', 'b']);
});
