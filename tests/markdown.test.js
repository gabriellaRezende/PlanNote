import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageSchema } from '../src/lib/extensions.js';
import { createMarkdown } from '../src/lib/markdown.js';

const schema = pageSchema();
const md = createMarkdown(schema);

// Monta um documento do editor de forma curta.
const t = (text, ...marks) => ({ type: 'text', text, ...(marks.length ? { marks: marks.map((m) => ({ type: m })) } : {}) });
const p = (...content) => ({ type: 'paragraph', ...(content.length ? { content } : {}) });
const doc = (...content) => schema.nodeFromJSON({ type: 'doc', content });

// O que importa: salvar e abrir de novo dá exatamente a mesma folha.
function roundTrip(d) {
  const text = md.toMarkdown(d);
  const back = md.fromMarkdown(text);
  assert.deepEqual(back.toJSON(), d.toJSON(), `Markdown gerado:\n${text}`);
  return text;
}

test('formatação vira Markdown legível', () => {
  const d = doc(
    { type: 'heading', attrs: { level: 2 }, content: [t('Elementos')] },
    p(t('Agente '), t('capaz', 'bold'), t(', objeto '), t('lícito', 'italic'), t(' e '), t('forma', 'highlight'), t(' '), t('prescrita', 'underline'), t(' '), t('velha', 'strike'), t(' '), t('art. 104', 'code')),
    { type: 'heading', attrs: { level: 3 }, content: [t('Subtítulo')] },
  );
  const text = roundTrip(d);
  assert.equal(
    text,
    '## Elementos\n\nAgente **capaz**, objeto *lícito* e ==forma== <u>prescrita</u> ~~velha~~ `art. 104`\n\n### Subtítulo',
  );
});

test('listas, checklist com subitem, citação e linha divisória', () => {
  const item = (...content) => ({ type: 'listItem', content });
  const task = (checked, ...content) => ({ type: 'taskItem', attrs: { checked }, content });
  const d = doc(
    { type: 'bulletList', content: [item(p(t('um'))), item(p(t('dois')), { type: 'bulletList', content: [item(p(t('dois e meio')))] })] },
    { type: 'orderedList', attrs: { start: 1 }, content: [item(p(t('primeiro'))), item(p(t('segundo')))] },
    { type: 'taskList', content: [task(true, p(t('Ler o código'))), task(false, p(t('Fazer resumo')), { type: 'taskList', content: [task(false, p(t('capítulo 2')))] })] },
    { type: 'blockquote', content: [p(t('Dica: tudo é salvo sozinho.'))] },
    { type: 'horizontalRule' },
    p(t('fim')),
  );
  const text = roundTrip(d);
  assert.match(text, /^- um\n- dois\n  - dois e meio\n/);
  assert.match(text, /1\. primeiro\n2\. segundo/);
  assert.match(text, /- \[x\] Ler o código\n- \[ \] Fazer resumo\n  - \[ \] capítulo 2/);
  assert.match(text, /> Dica: tudo é salvo sozinho\./);
});

test('tab no meio e no começo da linha', () => {
  const tab = { type: 'tab' };
  const d = doc(p(t('Prazo:'), tab, tab, t('10 anos')), p(tab, t('objeto lícito')), p(tab));
  const text = roundTrip(d);
  assert.match(text, /Prazo:\t\t10 anos/);
  assert.match(text, /&#9;objeto lícito/);
});

test('linhas em branco, quebra de linha e caracteres especiais continuam iguais', () => {
  const d = doc(
    p(t('antes')),
    p(),
    p(),
    p(t('linha 1'), { type: 'hardBreak' }, t('linha 2')),
    p(t('a == b, 2 * 3, [colchetes], # não é título, <u>não é sublinhado</u> e _sublinhado_, &nbsp; e a < b & c')),
    p(t('1. não é lista')),
  );
  const text = roundTrip(d);
  assert.match(text, /antes\n\n&nbsp;\n\n&nbsp;\n\nlinha 1\\\nlinha 2/);
});

test('folha vazia vira arquivo vazio e arquivo vazio vira folha vazia', () => {
  assert.equal(md.toMarkdown(doc(p())), '');
  assert.equal(md.fromMarkdown('').textContent, '');
});

test('Markdown escrito fora do PlanNote abre sem erro', () => {
  const back = md.fromMarkdown(
    '# Título grande\n\nTexto com [link](https://exemplo.com) e ![img](x.png).\nLinha seguida.\n\n#### Pequeno\n\n<div>html solto</div>\n\n```js\nconst a = 1;\n```\n\n* [X] feito\n* [ ] a fazer\n\n- misturada\n- [ ] não é checklist\n',
  );
  const json = back.toJSON();
  const types = json.content.map((n) => n.type);
  assert.deepEqual(types, ['heading', 'paragraph', 'heading', 'paragraph', 'codeBlock', 'taskList', 'bulletList']);
  assert.equal(json.content[0].attrs.level, 2);
  assert.equal(json.content[2].attrs.level, 3);
  assert.equal(back.child(1).textContent, 'Texto com link e . Linha seguida.');
  assert.equal(back.child(3).textContent, '<div>html solto</div>');
  assert.equal(json.content[5].content[0].attrs.checked, true);
});
