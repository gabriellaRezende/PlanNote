// Armazenamento em arquivos comuns, que dá para abrir sem o PlanNote:
//
//   <pasta de dados>/
//     Direito Civil/                 ← um caderno (o nome da pasta é o nome do caderno)
//       .caderno.json                ← cor, ordem das folhas… (arquivo oculto)
//       Contratos.md                 ← uma folha (o nome do arquivo é o assunto)
//       Responsabilidade civil.md
//     provas.json
//     .lixeira/                      ← o que for excluído vem para cá, nada é apagado de vez
//
// Cada folha .md começa com um cabeçalho que o PlanNote usa para reconhecer a folha:
//
//   ---
//   id: 3f2a…
//   criada: 2026-11-03T10:00:00.000Z
//   editada: 2026-11-30T11:03:00.000Z
//   ---
//
//   # Assunto da folha
//
//   Texto em Markdown…
//
// Quem converte o texto entre o editor e o Markdown é a interface (src/lib/markdown.js).
// Aqui só se lê e grava o texto pronto.
//
// Versões até a 0.1.x guardavam tudo em JSON numa pasta "cadernos/". Essa pasta continua sendo
// lida (como "antiga") até a interface converter tudo e chamar finishMigration().

const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const ID_RE = /^[A-Za-z0-9-]{6,64}$/;
const MAX_TITLE = 300;
const MAX_CONTENT = 5 * 1024 * 1024; // 5 MB de texto por folha
const MAX_PAGES = 10000;
const SORTS = ['manual', 'alfabetica', 'editada'];
const NB_META = '.caderno.json';
const LEGACY_DIR = 'cadernos';
const MAX_NAME = 80; // caracteres no nome de arquivo ou pasta

function assertId(id) {
  if (typeof id !== 'string' || !ID_RE.test(id)) {
    throw new Error('Identificador inválido.');
  }
}

function str(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function isoOr(value, fallback) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : fallback;
}

const newId = () => crypto.randomUUID();

async function writeFileAtomic(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${Date.now()}.tmp`);
  await fs.writeFile(tmp, text, 'utf8');
  await fs.rename(tmp, file);
}

const writeJsonAtomic = (file, data) => writeFileAtomic(file, JSON.stringify(data, null, 2));

/** Renomeia; se o original já não existe (apagado fora do app), segue sem erro. */
async function renameIfExists(from, to) {
  try {
    await fs.rename(from, to);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, 'utf8'));
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

// ---------- Nomes de arquivo ----------

/** Título → nome que funciona no Mac, no Windows e no iCloud/OneDrive. */
function safeName(title, fallback) {
  let s = String(title || '')
    .normalize('NFC')
    .replace(/\s*:\s*/g, ' - ')
    .replace(/[/\\*?"<>|\u0000-\u001f\u007f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
  const chars = Array.from(s);
  if (chars.length > MAX_NAME) s = chars.slice(0, MAX_NAME).join('').trim();
  s = s.replace(/[. ]+$/, '');
  if (!s) s = fallback;
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s += '_';
  return s;
}

const sameName = (a, b) => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();

/** "Contratos (2)" → "Contratos" */
const withoutCounter = (base) => base.replace(/ \(\d+\)$/, '');

/** Nome livre na pasta: "Contratos.md", "Contratos (2).md"… `current` é o nome que o item já usa. */
async function freeName(dir, base, ext, current) {
  let taken = [];
  try {
    taken = await fs.readdir(dir);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const busy = (name) => taken.some((t) => sameName(t, name) && !(current && sameName(t, current)));
  for (let i = 1; ; i++) {
    const name = i === 1 ? `${base}${ext}` : `${base} (${i})${ext}`;
    if (!busy(name)) return name;
  }
}

// ---------- Arquivo .md da folha ----------

function parsePageFile(text) {
  const src = String(text).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(src);
  if (!fm) return { meta: null, title: null, body: src };
  const meta = {};
  for (const line of fm[1].split('\n')) {
    const m = /^([A-Za-z]+):\s*(.*)$/.exec(line);
    if (m) meta[m[1]] = m[2].trim().replace(/^"(.*)"$/, '$1');
  }
  let body = src.slice(fm[0].length).replace(/^\n+/, '');
  let title = '';
  const heading = /^# (.*)(\n|$)/.exec(body);
  if (heading) {
    title = heading[1].trim();
    body = body.slice(heading[0].length).replace(/^\n+/, '');
  }
  return { meta, title, body };
}

function formatPageFile(page) {
  const blocks = [`---\nid: ${page.id}\ncriada: ${page.createdAt}\neditada: ${page.updatedAt}\n---`];
  if (page.title) blocks.push(`# ${page.title}`);
  const body = page.markdown.replace(/\s+$/, '');
  if (body) blocks.push(body);
  return `${blocks.join('\n\n')}\n`;
}

// ---------- Armazenamento ----------

function createStorage(dataDir) {
  const examsFile = path.join(dataDir, 'provas.json');
  const trashDir = path.join(dataDir, '.lixeira');
  const legacyDir = path.join(dataDir, LEGACY_DIR);

  // Onde está cada coisa: id do caderno → nome da pasta; id da folha → { caderno, arquivo }.
  let index = null;

  // Uma operação por vez: renomear uma pasta no meio de outra gravação daria erro.
  let queue = Promise.resolve();
  const serial = (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };

  const nbDir = (id) => {
    const dir = index?.notebooks.get(id);
    if (!dir) throw new Error('O caderno não foi encontrado.');
    return path.join(dataDir, dir);
  };

  async function ensureIndex() {
    if (!index) await scan();
  }

  async function moveToTrash(target, name) {
    if (!(await exists(target))) return;
    await fs.mkdir(trashDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    await fs.rename(target, path.join(trashDir, `${stamp}-${name}`));
  }

  function cleanNotebook(nb) {
    assertId(nb?.id);
    const now = new Date().toISOString();
    const order = Array.isArray(nb.pageOrder) ? nb.pageOrder.filter((id) => typeof id === 'string' && ID_RE.test(id)) : [];
    return {
      id: nb.id,
      title: str(nb.title, MAX_TITLE) || 'Caderno sem nome',
      color: str(nb.color, 32) || 'azul',
      // Ordem das folhas: 'manual' (arrastando), 'alfabetica' ou 'editada' (última editada primeiro).
      sort: SORTS.includes(nb.sort) ? nb.sort : 'manual',
      pageOrder: [...new Set(order)].slice(0, MAX_PAGES),
      createdAt: isoOr(nb.createdAt, now),
      updatedAt: isoOr(nb.updatedAt, now),
    };
  }

  function cleanPage(page) {
    assertId(page?.id);
    const now = new Date().toISOString();
    return {
      id: page.id,
      title: str(page.title, MAX_TITLE).replace(/[\r\n]+/g, ' '),
      markdown: str(page.markdown, MAX_CONTENT),
      createdAt: isoOr(page.createdAt, now),
      updatedAt: isoOr(page.updatedAt, now),
    };
  }

  function cleanExam(exam) {
    assertId(exam?.id);
    const date = /^\d{4}-\d{2}-\d{2}$/.test(exam.date) ? exam.date : null;
    if (!date) throw new Error('Data da prova inválida.');
    return {
      id: exam.id,
      title: str(exam.title, MAX_TITLE) || 'Prova',
      notebookId: typeof exam.notebookId === 'string' && ID_RE.test(exam.notebookId) ? exam.notebookId : null,
      date,
      time: /^\d{2}:\d{2}$/.test(exam.time) ? exam.time : '',
      notes: str(exam.notes, 5000),
    };
  }

  // Lê as folhas de uma pasta de caderno.
  async function scanPages(nb, dirName, seenPages, problems) {
    const dir = path.join(dataDir, dirName);
    const files = (await fs.readdir(dir)).filter((f) => f.toLowerCase().endsWith('.md') && !f.startsWith('.'));
    for (const file of files) {
      const full = path.join(dir, file);
      try {
        const [text, stat] = await Promise.all([fs.readFile(full, 'utf8'), fs.stat(full)]);
        const parsed = parsePageFile(text);
        const stem = file.slice(0, -3);
        let { meta, title, body } = parsed;
        // Arquivo criado fora do PlanNote (ou copiado de outra folha): ganha um id próprio.
        const adopt = !meta || !ID_RE.test(meta.id || '') || seenPages.has(meta.id);
        const page = {
          id: adopt ? newId() : meta.id,
          title: meta ? title : stem,
          markdown: body,
          createdAt: isoOr(meta?.criada, stat.birthtime.toISOString()),
          updatedAt: isoOr(meta?.editada, stat.mtime.toISOString()),
        };
        if (adopt) await writeFileAtomic(full, formatPageFile(page));
        seenPages.add(page.id);
        index.pages.set(page.id, { nbId: nb.id, file });
        nb.pages.push(page);
      } catch (err) {
        problems.push(`Folha ${file} em ${nb.title}: ${err.message}`);
      }
    }
  }

  // Formato antigo (até a 0.1.x): cadernos/<id>/caderno.json e cadernos/<id>/folhas/<id>.json.
  async function scanLegacy(notebooks, problems) {
    const byId = new Map(notebooks.map((nb) => [nb.id, nb]));
    const entries = await fs.readdir(legacyDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || !ID_RE.test(entry.name)) continue;
      const dir = path.join(legacyDir, entry.name);
      let nb;
      try {
        nb = cleanNotebook(await readJson(path.join(dir, 'caderno.json')));
      } catch (err) {
        problems.push(`Caderno antigo ${entry.name}: ${err.message}`);
        continue;
      }
      // Se a conversão já começou antes, o caderno novo vale; só faltam as folhas que não foram.
      let target = byId.get(nb.id);
      if (!target) {
        target = { ...nb, pages: [], legacy: true };
        notebooks.push(target);
        byId.set(nb.id, target);
      }
      let files = [];
      try {
        files = await fs.readdir(path.join(dir, 'folhas'));
      } catch (err) {
        if (err.code !== 'ENOENT') problems.push(`Folhas antigas de ${nb.title}: ${err.message}`);
      }
      for (const file of files) {
        if (!file.endsWith('.json')) continue;
        try {
          const raw = await readJson(path.join(dir, 'folhas', file));
          assertId(raw?.id);
          if (index.pages.has(raw.id)) continue;
          const now = new Date().toISOString();
          target.pages.push({
            id: raw.id,
            title: str(raw.title, MAX_TITLE),
            content: str(raw.content, MAX_CONTENT), // HTML: a interface converte para Markdown
            createdAt: isoOr(raw.createdAt, now),
            updatedAt: isoOr(raw.updatedAt, now),
            legacy: true,
          });
        } catch (err) {
          problems.push(`Folha antiga ${file} em ${nb.title}: ${err.message}`);
        }
      }
    }
  }

  async function scan() {
    const problems = [];
    const notebooks = [];
    index = { notebooks: new Map(), pages: new Map() };
    await fs.mkdir(dataDir, { recursive: true });

    const seenPages = new Set();
    let legacy = false;
    const entries = await fs.readdir(dataDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const dirName = entry.name;
      const metaFile = path.join(dataDir, dirName, NB_META);
      try {
        let nb;
        if (await exists(metaFile)) {
          const raw = await readJson(metaFile);
          const dup = !ID_RE.test(raw?.id || '') || index.notebooks.has(raw.id);
          nb = cleanNotebook(dup ? { ...raw, id: newId() } : raw);
          // Pasta renomeada no Finder/Explorer: o nome da pasta passa a ser o nome do caderno.
          const renamed = !sameName(withoutCounter(dirName), safeName(nb.title, 'Caderno'));
          if (renamed) nb.title = dirName;
          if (dup || renamed) await writeJsonAtomic(metaFile, nb);
        } else if (dirName === LEGACY_DIR) {
          legacy = true;
          continue;
        } else {
          // Pasta criada fora do PlanNote com arquivos .md: vira um caderno.
          const hasMd = (await fs.readdir(path.join(dataDir, dirName))).some((f) => f.toLowerCase().endsWith('.md'));
          if (!hasMd) continue;
          nb = cleanNotebook({ id: newId(), title: dirName });
          await writeJsonAtomic(metaFile, nb);
        }
        nb.pages = [];
        index.notebooks.set(nb.id, dirName);
        await scanPages(nb, dirName, seenPages, problems);
        notebooks.push(nb);
      } catch (err) {
        problems.push(`Caderno ${dirName}: ${err.message}`);
      }
    }

    if (legacy) {
      try {
        await scanLegacy(notebooks, problems);
      } catch (err) {
        problems.push(`Cadernos antigos: ${err.message}`);
      }
    }

    let exams = [];
    try {
      const raw = await readJson(examsFile);
      const list = Array.isArray(raw?.provas) ? raw.provas : [];
      for (const e of list) {
        try {
          exams.push(cleanExam(e));
        } catch (err) {
          problems.push(`Prova ${e?.title ?? ''}: ${err.message}`);
        }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') problems.push(`provas.json: ${err.message}`);
    }

    return { dataDir, notebooks, exams, problems, legacy };
  }

  return {
    dataDir,

    loadAll: () => serial(scan),

    saveNotebook: (nb) =>
      serial(async () => {
        await ensureIndex();
        const clean = cleanNotebook(nb);
        const wanted = safeName(clean.title, 'Caderno');
        let dirName = index.notebooks.get(clean.id);
        if (!dirName) {
          dirName = await freeName(dataDir, wanted, '');
          await fs.mkdir(path.join(dataDir, dirName), { recursive: true });
        } else if (withoutCounter(dirName) !== wanted) {
          // Caderno renomeado: a pasta é renomeada junto.
          const next = await freeName(dataDir, wanted, '', dirName);
          await fs.rename(path.join(dataDir, dirName), path.join(dataDir, next));
          dirName = next;
        }
        index.notebooks.set(clean.id, dirName);
        await writeJsonAtomic(path.join(dataDir, dirName, NB_META), clean);
        return clean;
      }),

    deleteNotebook: (id) =>
      serial(async () => {
        assertId(id);
        await ensureIndex();
        const dirName = index.notebooks.get(id);
        if (!dirName) return;
        await moveToTrash(path.join(dataDir, dirName), dirName);
        index.notebooks.delete(id);
        for (const [pageId, loc] of index.pages) if (loc.nbId === id) index.pages.delete(pageId);
      }),

    savePage: (notebookId, page) =>
      serial(async () => {
        assertId(notebookId);
        await ensureIndex();
        const clean = cleanPage(page);
        const dir = nbDir(notebookId);
        const wanted = safeName(clean.title, 'Sem assunto');
        const loc = index.pages.get(clean.id);
        let file;
        if (loc && loc.nbId === notebookId) {
          file = loc.file;
          if (withoutCounter(file.slice(0, -3)) !== wanted) {
            // Assunto mudou: o arquivo é renomeado junto (antes de gravar, para nunca ter dois).
            const next = await freeName(dir, wanted, '.md', file);
            await renameIfExists(path.join(dir, file), path.join(dir, next));
            file = next;
          }
        } else {
          file = await freeName(dir, wanted, '.md');
          if (loc) {
            // Estava em outro caderno: sai de lá.
            const oldDir = path.join(dataDir, index.notebooks.get(loc.nbId) || '');
            await renameIfExists(path.join(oldDir, loc.file), path.join(dir, file));
          }
        }
        await writeFileAtomic(path.join(dir, file), formatPageFile(clean));
        index.pages.set(clean.id, { nbId: notebookId, file });
        return { ...clean, file };
      }),

    // Passa a folha para outro caderno. O arquivo é movido, não copiado: não fica folha repetida.
    movePage: (fromNotebookId, toNotebookId, pageId) =>
      serial(async () => {
        assertId(fromNotebookId);
        assertId(toNotebookId);
        assertId(pageId);
        await ensureIndex();
        if (fromNotebookId === toNotebookId) return;
        if (!index.notebooks.has(toNotebookId)) throw new Error('O caderno de destino não existe mais.');
        const loc = index.pages.get(pageId);
        if (!loc || loc.nbId !== fromNotebookId) throw new Error('A folha não foi encontrada.');
        const fromDir = nbDir(fromNotebookId);
        const toDir = nbDir(toNotebookId);
        const file = await freeName(toDir, withoutCounter(loc.file.slice(0, -3)), '.md');
        await fs.rename(path.join(fromDir, loc.file), path.join(toDir, file));
        index.pages.set(pageId, { nbId: toNotebookId, file });
      }),

    deletePage: (notebookId, pageId) =>
      serial(async () => {
        assertId(notebookId);
        assertId(pageId);
        await ensureIndex();
        const loc = index.pages.get(pageId);
        if (!loc) return;
        await moveToTrash(path.join(nbDir(loc.nbId), loc.file), loc.file);
        index.pages.delete(pageId);
      }),

    saveExams: (exams) =>
      serial(async () => {
        if (!Array.isArray(exams)) throw new Error('Lista de provas inválida.');
        const clean = exams.map(cleanExam);
        await writeJsonAtomic(examsFile, { versao: 1, provas: clean });
        return clean;
      }),

    // Depois que a interface converteu tudo para .md, os JSON antigos vão para a lixeira.
    finishMigration: () =>
      serial(async () => {
        if (!(await exists(legacyDir)) || (await exists(path.join(legacyDir, NB_META)))) return;
        await moveToTrash(legacyDir, 'cadernos-antigos-em-json');
      }),
  };
}

// Diz se uma pasta já tem dados do PlanNote (para não sobrescrever ao trocar de pasta).
async function hasPlanNoteData(dir) {
  if ((await exists(path.join(dir, LEGACY_DIR))) || (await exists(path.join(dir, 'provas.json')))) return true;
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && (await exists(path.join(dir, entry.name, NB_META)))) return true;
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return false;
}

async function isEmptyDir(dir) {
  try {
    const items = (await fs.readdir(dir)).filter((n) => !n.startsWith('.'));
    return items.length === 0;
  } catch (err) {
    if (err.code === 'ENOENT') return true;
    throw err;
  }
}

module.exports = { createStorage, hasPlanNoteData, isEmptyDir, safeName, parsePageFile, formatPageFile, ID_RE, SORTS };
