import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createStorage, safeName, hasPlanNoteData } = require('../electron/storage.cjs');

async function tempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'plannote-test-'));
}

const ls = async (dir) => (await fs.readdir(dir)).sort();
const read = (file) => fs.readFile(file, 'utf8');
const byId = (data) => Object.fromEntries(data.notebooks.map((nb) => [nb.id, nb]));

test('cada caderno é uma pasta e cada folha um .md com o assunto no nome', async () => {
  const dir = await tempDir();
  const s = createStorage(dir);
  await s.saveNotebook({ id: 'caderno-1', title: 'Direito Civil', color: 'verde' });
  await s.savePage('caderno-1', {
    id: 'folha-01',
    title: 'Contratos',
    markdown: '## Elementos\n\n**Agente capaz**',
    createdAt: '2026-11-03T10:00:00.000Z',
    updatedAt: '2026-11-30T11:03:00.000Z',
  });
  await s.saveExams([{ id: 'prova-1', title: 'P1', notebookId: 'caderno-1', date: '2026-12-10', time: '08:00' }]);

  assert.deepEqual(await ls(dir), ['Direito Civil', 'provas.json']);
  assert.deepEqual(await ls(path.join(dir, 'Direito Civil')), ['.caderno.json', 'Contratos.md']);
  assert.equal(
    await read(path.join(dir, 'Direito Civil', 'Contratos.md')),
    '---\nid: folha-01\ncriada: 2026-11-03T10:00:00.000Z\neditada: 2026-11-30T11:03:00.000Z\n---\n\n# Contratos\n\n## Elementos\n\n**Agente capaz**\n',
  );

  const data = await createStorage(dir).loadAll();
  assert.equal(data.notebooks[0].title, 'Direito Civil');
  assert.equal(data.notebooks[0].color, 'verde');
  const page = data.notebooks[0].pages[0];
  assert.deepEqual(
    { id: page.id, title: page.title, markdown: page.markdown, createdAt: page.createdAt },
    { id: 'folha-01', title: 'Contratos', markdown: '## Elementos\n\n**Agente capaz**\n', createdAt: '2026-11-03T10:00:00.000Z' },
  );
  assert.equal(data.exams[0].date, '2026-12-10');
  assert.equal(data.legacy, false);
  assert.deepEqual(data.problems, []);
});

test('renomear caderno ou folha renomeia a pasta e o arquivo, sem deixar cópia', async () => {
  const dir = await tempDir();
  const s = createStorage(dir);
  await s.saveNotebook({ id: 'caderno-1', title: 'Civil' });
  await s.savePage('caderno-1', { id: 'folha-01', title: '', markdown: 'oi' });
  assert.deepEqual(await ls(path.join(dir, 'Civil')), ['.caderno.json', 'Sem assunto.md']);

  await s.savePage('caderno-1', { id: 'folha-01', title: 'Contratos', markdown: 'oi' });
  await s.savePage('caderno-1', { id: 'folha-01', title: 'contratos', markdown: 'oi' }); // só maiúscula/minúscula
  await s.saveNotebook({ id: 'caderno-1', title: 'Direito Civil' });
  assert.deepEqual(await ls(dir), ['Direito Civil']);
  assert.deepEqual(await ls(path.join(dir, 'Direito Civil')), ['.caderno.json', 'contratos.md']);
});

test('assuntos repetidos e caracteres proibidos ganham nomes que funcionam', async () => {
  const dir = await tempDir();
  const s = createStorage(dir);
  await s.saveNotebook({ id: 'caderno-1', title: 'A/B: Civil?' });
  await s.savePage('caderno-1', { id: 'folha-01', title: 'Resumo', markdown: '' });
  await s.savePage('caderno-1', { id: 'folha-02', title: 'Resumo', markdown: '' });
  await s.savePage('caderno-1', { id: 'folha-03', title: 'resumo', markdown: '' });
  assert.deepEqual(await ls(dir), ['A-B - Civil-']);
  assert.deepEqual(await ls(path.join(dir, 'A-B - Civil-')), ['.caderno.json', 'Resumo (2).md', 'Resumo.md', 'resumo (3).md']);

  assert.equal(safeName('  ..oculto. ', 'x'), 'oculto');
  assert.equal(safeName('CON', 'x'), 'CON_');
  assert.equal(safeName('', 'Sem assunto'), 'Sem assunto');
  assert.equal(Array.from(safeName('á'.repeat(200), 'x')).length, 80);

  const data = await s.loadAll();
  assert.deepEqual(data.notebooks[0].pages.map((p) => p.title).sort(), ['Resumo', 'Resumo', 'resumo']);
  assert.equal(data.notebooks[0].title, 'A/B: Civil?');
});

test('move uma folha para outro caderno sem deixar cópia', async () => {
  const dir = await tempDir();
  const s = createStorage(dir);
  await s.saveNotebook({ id: 'caderno-1', title: 'A' });
  await s.saveNotebook({ id: 'caderno-2', title: 'B' });
  await s.savePage('caderno-1', { id: 'folha-01', title: 'Viajante', markdown: 'texto' });
  await s.savePage('caderno-2', { id: 'folha-02', title: 'Viajante', markdown: 'outra' });

  await s.movePage('caderno-1', 'caderno-2', 'folha-01');
  assert.deepEqual(await ls(path.join(dir, 'A')), ['.caderno.json']);
  assert.deepEqual(await ls(path.join(dir, 'B')), ['.caderno.json', 'Viajante (2).md', 'Viajante.md']);

  // Continua salvando no lugar novo.
  await s.savePage('caderno-2', { id: 'folha-01', title: 'Viajante', markdown: 'editada' });
  const data = await createStorage(dir).loadAll();
  const pages = byId(data)['caderno-2'].pages;
  assert.equal(pages.find((p) => p.id === 'folha-01').markdown, 'editada\n');
  assert.equal(byId(data)['caderno-1'].pages.length, 0);
});

test('não move para caderno que não existe nem com identificador inválido', async () => {
  const dir = await tempDir();
  const s = createStorage(dir);
  await s.saveNotebook({ id: 'caderno-1', title: 'A' });
  await s.savePage('caderno-1', { id: 'folha-01', title: 'X', markdown: '' });
  await assert.rejects(s.movePage('caderno-1', 'caderno-9', 'folha-01'), /não existe/);
  await assert.rejects(s.movePage('caderno-1', '../fora', 'folha-01'));
  const data = await s.loadAll();
  assert.equal(data.notebooks[0].pages.length, 1);
});

test('excluir manda para a .lixeira em vez de apagar', async () => {
  const dir = await tempDir();
  const s = createStorage(dir);
  await s.saveNotebook({ id: 'caderno-1', title: 'A' });
  await s.savePage('caderno-1', { id: 'folha-01', title: 'X', markdown: 'x' });
  await s.savePage('caderno-1', { id: 'folha-02', title: 'Y', markdown: 'y' });
  await s.deletePage('caderno-1', 'folha-01');
  await s.deleteNotebook('caderno-1');

  const data = await s.loadAll();
  assert.equal(data.notebooks.length, 0);
  const trash = await ls(path.join(dir, '.lixeira'));
  assert.equal(trash.length, 2);
  assert.ok(trash.some((n) => n.endsWith('-X.md')));
  assert.ok(trash.some((n) => n.endsWith('-A')));
});

test('recusa identificadores que tentariam sair da pasta', async () => {
  const s = createStorage(await tempDir());
  await assert.rejects(s.saveNotebook({ id: '../../fora', title: 'x' }));
  await s.saveNotebook({ id: 'caderno-1', title: 'A' });
  await assert.rejects(s.savePage('caderno-1', { id: '../x', title: 'x' }));
  await assert.rejects(s.savePage('caderno-99', { id: 'folha-01', title: 'x' }), /não foi encontrado/);
  await assert.rejects(s.saveExams([{ id: 'prova-1', title: 'P', date: 'amanhã' }]));
});

test('guarda a ordem das folhas e o tipo de ordenação do caderno', async () => {
  const dir = await tempDir();
  const s = createStorage(dir);
  await s.saveNotebook({ id: 'caderno-1', title: 'A', sort: 'alfabetica', pageOrder: ['folha-02', 'folha-01', '../x', 'folha-02'] });
  await s.saveNotebook({ id: 'caderno-2', title: 'B', sort: 'qualquer' });
  const data = await createStorage(dir).loadAll();
  assert.equal(byId(data)['caderno-1'].sort, 'alfabetica');
  assert.deepEqual(byId(data)['caderno-1'].pageOrder, ['folha-02', 'folha-01']);
  assert.equal(byId(data)['caderno-2'].sort, 'manual');
});

test('arquivos e pastas criados fora do PlanNote viram cadernos e folhas', async () => {
  const dir = await tempDir();
  await fs.mkdir(path.join(dir, 'Anotações soltas'));
  await fs.writeFile(path.join(dir, 'Anotações soltas', 'Ideias.md'), 'Uma **ideia**.\n');
  await fs.mkdir(path.join(dir, 'Pasta sem md'));
  await fs.writeFile(path.join(dir, 'Pasta sem md', 'foto.png'), 'x');

  const data = await createStorage(dir).loadAll();
  assert.equal(data.notebooks.length, 1);
  const nb = data.notebooks[0];
  assert.equal(nb.title, 'Anotações soltas');
  assert.equal(nb.pages[0].title, 'Ideias');
  assert.equal(nb.pages[0].markdown, 'Uma **ideia**.\n');

  // Ganharam identificação e continuam com os mesmos ids ao abrir de novo.
  const again = await createStorage(dir).loadAll();
  assert.equal(again.notebooks[0].id, nb.id);
  assert.equal(again.notebooks[0].pages[0].id, nb.pages[0].id);
  assert.match(await read(path.join(dir, 'Anotações soltas', 'Ideias.md')), /^---\nid: .+\n[\s\S]*# Ideias\n\nUma \*\*ideia\*\*\.\n$/);
});

test('pasta renomeada no Finder muda o nome do caderno; folha copiada ganha outro id', async () => {
  const dir = await tempDir();
  const s = createStorage(dir);
  await s.saveNotebook({ id: 'caderno-1', title: 'Civil' });
  await s.savePage('caderno-1', { id: 'folha-01', title: 'Contratos', markdown: 'oi' });
  await fs.rename(path.join(dir, 'Civil'), path.join(dir, 'Direito Civil'));
  await fs.copyFile(path.join(dir, 'Direito Civil', 'Contratos.md'), path.join(dir, 'Direito Civil', 'Contratos cópia.md'));

  const data = await createStorage(dir).loadAll();
  assert.equal(data.notebooks[0].title, 'Direito Civil');
  const ids = data.notebooks[0].pages.map((p) => p.id);
  assert.equal(new Set(ids).size, 2);
  assert.ok(ids.includes('folha-01'));
});

test('arquivo corrompido não impede de abrir o resto', async () => {
  const dir = await tempDir();
  const s = createStorage(dir);
  await s.saveNotebook({ id: 'caderno-1', title: 'Bom' });
  await s.savePage('caderno-1', { id: 'folha-01', title: 'Ok', markdown: '' });
  await fs.mkdir(path.join(dir, 'Ruim'));
  await fs.writeFile(path.join(dir, 'Ruim', '.caderno.json'), '{quebrado');

  const data = await createStorage(dir).loadAll();
  assert.equal(data.notebooks.length, 1);
  assert.equal(data.notebooks[0].pages.length, 1);
  assert.equal(data.problems.length, 1);
});

test('cadernos antigos em JSON são lidos para conversão e depois vão para a lixeira', async () => {
  const dir = await tempDir();
  const old = path.join(dir, 'cadernos', 'caderno-1');
  await fs.mkdir(path.join(old, 'folhas'), { recursive: true });
  await fs.writeFile(path.join(old, 'caderno.json'), JSON.stringify({ id: 'caderno-1', title: 'Civil', color: 'roxo' }));
  await fs.writeFile(path.join(old, 'folhas', 'folha-01.json'), JSON.stringify({ id: 'folha-01', title: 'A', content: '<p>um</p>' }));
  await fs.writeFile(path.join(old, 'folhas', 'folha-02.json'), JSON.stringify({ id: 'folha-02', title: 'B', content: '<p>dois</p>' }));
  assert.equal(await hasPlanNoteData(dir), true);

  const s = createStorage(dir);
  let data = await s.loadAll();
  assert.equal(data.legacy, true);
  const nb = data.notebooks[0];
  assert.equal(nb.legacy, true);
  assert.equal(nb.color, 'roxo');
  assert.deepEqual(nb.pages.map((p) => [p.id, p.content, p.legacy]), [['folha-01', '<p>um</p>', true], ['folha-02', '<p>dois</p>', true]]);

  // A conversão para no meio (só o caderno e a primeira folha)…
  await s.saveNotebook(nb);
  await s.savePage('caderno-1', { id: 'folha-01', title: 'A', markdown: 'um' });

  // …e ao abrir de novo não aparece nada repetido: só falta a segunda folha.
  data = await createStorage(dir).loadAll();
  assert.equal(data.notebooks.length, 1);
  assert.equal(data.notebooks[0].legacy, undefined);
  assert.deepEqual(data.notebooks[0].pages.map((p) => [p.id, Boolean(p.legacy)]).sort(), [['folha-01', false], ['folha-02', true]]);

  const s2 = createStorage(dir);
  await s2.loadAll();
  await s2.savePage('caderno-1', { id: 'folha-02', title: 'B', markdown: 'dois' });
  await s2.finishMigration();

  assert.deepEqual(await ls(dir), ['.lixeira', 'Civil']);
  assert.ok((await ls(path.join(dir, '.lixeira')))[0].endsWith('-cadernos-antigos-em-json'));
  data = await createStorage(dir).loadAll();
  assert.equal(data.legacy, false);
  assert.deepEqual(data.notebooks[0].pages.map((p) => p.markdown).sort(), ['dois\n', 'um\n']);
});
