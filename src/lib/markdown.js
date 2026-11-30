// Conversão do conteúdo da folha para Markdown e de volta.
//
// As folhas ficam salvas em .md para dar para abrir em qualquer editor de texto.
// O que o Markdown comum não tem ganha a forma mais usada por aí:
//   marca-texto  → ==texto==          sublinhado → <u>texto</u>
//   checklist    → - [ ] / - [x]      tab        → tabulação de verdade (no começo da linha, &#9;)
//   linha vazia  → &nbsp;             (senão o Markdown junta as linhas em branco)
//
// Esta parte não usa a tela (DOM), então roda também nos testes automáticos.

import MarkdownIt from 'markdown-it';
import { MarkdownParser, MarkdownSerializer } from '@tiptap/pm/markdown';

// ---------- Leitura (Markdown → folha) ----------

// ==marca-texto==
function highlightRule(state, silent) {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x3d || state.src.charCodeAt(start + 1) !== 0x3d) return false;
  const end = state.src.indexOf('==', start + 2);
  if (end < 0 || end > state.posMax - 2 || end === start + 2) return false;
  if (!silent) {
    const oldMax = state.posMax;
    state.push('mark_open', 'mark', 1);
    state.pos = start + 2;
    state.posMax = end;
    state.md.inline.tokenize(state);
    state.posMax = oldMax;
    state.push('mark_close', 'mark', -1);
  }
  state.pos = end + 2;
  return true;
}

const CHECK_RE = /^\[([ xX])\](?:\s+|$)/;

// Listas em que todos os itens começam com [ ] ou [x] viram checklist.
function taskLists(state) {
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== 'bullet_list_open') continue;
    const level = tokens[i].level;
    let close = i + 1;
    while (close < tokens.length && !(tokens[close].type === 'bullet_list_close' && tokens[close].level === level)) close++;
    const items = [];
    for (let j = i + 1; j < close; j++) {
      if (tokens[j].type === 'list_item_open' && tokens[j].level === level + 1) items.push(j);
    }
    const isTask = items.length > 0 && items.every((j) => tokens[j + 1]?.type === 'paragraph_open' && CHECK_RE.test(tokens[j + 2]?.content || ''));
    if (!isTask) continue;

    tokens[i].type = 'task_list_open';
    tokens[close].type = 'task_list_close';
    for (const j of items) {
      const inline = tokens[j + 2];
      const checked = /x/i.test(CHECK_RE.exec(inline.content)[1]);
      tokens[j].type = 'task_item_open';
      tokens[j].attrSet('checked', String(checked));
      // Fecha o item correspondente.
      for (let k = j + 1; k < close; k++) {
        if (tokens[k].type === 'list_item_close' && tokens[k].level === tokens[j].level) {
          tokens[k].type = 'task_item_close';
          break;
        }
      }
      // Tira o "[ ] " do começo do texto.
      const prefix = CHECK_RE.exec(inline.content)[0];
      inline.content = inline.content.slice(prefix.length);
      let rest = prefix.length;
      while (rest > 0 && inline.children?.length) {
        const first = inline.children[0];
        if (first.type !== 'text') break;
        if (first.content.length <= rest) {
          rest -= first.content.length;
          inline.children.shift();
        } else {
          first.content = first.content.slice(rest);
          rest = 0;
        }
      }
    }
  }
}

function textToken(state, content) {
  const tok = new state.Token('text', '', 0);
  tok.content = content;
  return tok;
}

// Ajustes nos pedaços de texto: <u>, <br>, tabs e a linha vazia (&nbsp;).
function inlineFixes(state) {
  for (const block of state.tokens) {
    if (block.type !== 'inline' || !block.children) continue;
    const out = [];
    for (const tok of block.children) {
      if (tok.type === 'html_inline') {
        const tag = tok.content.trim().toLowerCase();
        if (tag === '<u>') out.push(new state.Token('underline_open', 'u', 1));
        else if (tag === '</u>') out.push(new state.Token('underline_close', 'u', -1));
        else if (/^<br\s*\/?>$/.test(tag)) out.push(new state.Token('hardbreak', 'br', 0));
        else out.push(textToken(state, tok.content)); // outro HTML: fica como texto
        continue;
      }
      if (tok.type === 'text' && tok.content.includes('\t')) {
        tok.content.split(/(\t)/).forEach((part) => {
          if (part === '\t') out.push(new state.Token('tab', '', 0));
          else if (part) out.push(textToken(state, part));
        });
        continue;
      }
      out.push(tok);
    }
    // Uma linha só com &nbsp; é uma linha em branco do caderno.
    if (out.length === 1 && out[0].type === 'text' && out[0].content === ' ') out.length = 0;
    block.children = out;
  }
}

// HTML solto em bloco (por exemplo, colado de outro lugar): fica como parágrafo de texto.
function htmlBlocks(state) {
  const tokens = state.tokens;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const tok = tokens[i];
    if (tok.type !== 'html_block') continue;
    const open = new state.Token('paragraph_open', 'p', 1);
    const inline = new state.Token('inline', '', 0);
    inline.content = tok.content.trim();
    inline.children = []; // o leitor de texto preenche depois (e as tags viram texto em inlineFixes)
    const close = new state.Token('paragraph_close', 'p', -1);
    tokens.splice(i, 1, open, inline, close);
  }
}

function createTokenizer() {
  const md = new MarkdownIt('commonmark', { html: true });
  md.enable('strikethrough');
  md.inline.ruler.before('emphasis', 'highlight', highlightRule);
  md.core.ruler.after('block', 'html_blocks', htmlBlocks);
  md.core.ruler.push('task_lists', taskLists);
  md.core.ruler.push('inline_fixes', inlineFixes);
  return md;
}

const PARSE_TOKENS = {
  blockquote: { block: 'blockquote' },
  paragraph: { block: 'paragraph' },
  list_item: { block: 'listItem' },
  bullet_list: { block: 'bulletList' },
  ordered_list: { block: 'orderedList', getAttrs: (tok) => ({ start: Number(tok.attrGet('start')) || 1 }) },
  task_list: { block: 'taskList' },
  task_item: { block: 'taskItem', getAttrs: (tok) => ({ checked: tok.attrGet('checked') === 'true' }) },
  // O editor só tem título (##) e subtítulo (###); os outros níveis viram o mais próximo.
  heading: { block: 'heading', getAttrs: (tok) => ({ level: Math.min(3, Math.max(2, Number(tok.tag.slice(1)))) }) },
  code_block: { block: 'codeBlock', noCloseToken: true },
  fence: { block: 'codeBlock', getAttrs: (tok) => ({ language: tok.info || null }), noCloseToken: true },
  hr: { node: 'horizontalRule' },
  hardbreak: { node: 'hardBreak' },
  tab: { node: 'tab' },
  em: { mark: 'italic' },
  strong: { mark: 'bold' },
  s: { mark: 'strike' },
  mark: { mark: 'highlight' },
  underline: { mark: 'underline' },
  code_inline: { mark: 'code', noCloseToken: true },
  // O editor não tem links nem imagens: fica só o texto do link.
  link: { ignore: true },
  image: { ignore: true, noCloseToken: true },
};

// ---------- Escrita (folha → Markdown) ----------

// Texto: além do escape normal, o que a pessoa digitou não pode virar outra coisa ao ler de
// volta: "==" (marca-texto), "<u>" e outras tags, e entidades como "&nbsp;".
const LITERAL_RE = /(==|<(?=[A-Za-z/!?])|&(?=#?[A-Za-z0-9]+;))/;
function writeText(state, node) {
  node.text.split(LITERAL_RE).forEach((part) => {
    if (part === '==') state.text('\\=\\=', false);
    else if (part === '<' || part === '&') state.text(`\\${part}`, false);
    else if (part) state.text(part);
  });
}

const SERIALIZE_NODES = {
  doc: (state, node) => state.renderContent(node),
  paragraph(state, node) {
    if (node.childCount === 0) state.write('&nbsp;');
    else state.renderInline(node);
    state.closeBlock(node);
  },
  heading(state, node) {
    state.write(`${'#'.repeat(node.attrs.level)} `);
    state.renderInline(node, false);
    state.closeBlock(node);
  },
  blockquote(state, node) {
    state.wrapBlock('> ', null, node, () => state.renderContent(node));
  },
  codeBlock(state, node) {
    const backticks = node.textContent.match(/`{3,}/gm);
    const fence = backticks ? `${backticks.sort().slice(-1)[0]}\`` : '```';
    state.write(`${fence}${node.attrs.language || ''}\n`);
    state.text(node.textContent, false);
    state.write('\n');
    state.write(fence);
    state.closeBlock(node);
  },
  horizontalRule(state, node) {
    state.write('---');
    state.closeBlock(node);
  },
  bulletList(state, node) {
    state.renderList(node, '  ', () => '- ');
  },
  orderedList(state, node) {
    const start = node.attrs.start || 1;
    const width = String(start + node.childCount - 1).length;
    const space = ' '.repeat(width + 2);
    state.renderList(node, space, (i) => {
      const n = String(start + i);
      return `${' '.repeat(width - n.length)}${n}. `;
    });
  },
  listItem: (state, node) => state.renderContent(node),
  taskList(state, node) {
    state.renderList(node, '  ', (i) => `- [${node.child(i).attrs.checked ? 'x' : ' '}] `);
  },
  taskItem: (state, node) => state.renderContent(node),
  hardBreak(state, node, parent, index) {
    for (let i = index + 1; i < parent.childCount; i++) {
      if (parent.child(i).type !== node.type) {
        state.write('\\\n');
        return;
      }
    }
  },
  tab(state, node, parent, index) {
    // No começo da linha, uma tabulação faria o Markdown achar que é um bloco de código.
    const lineStart = index === 0 || parent.child(index - 1).type.name === 'hardBreak';
    state.text(lineStart ? '&#9;' : '\t', false);
  },
  text: writeText,
};

const SERIALIZE_MARKS = {
  bold: { open: '**', close: '**', mixable: true, expelEnclosingWhitespace: true },
  italic: { open: '*', close: '*', mixable: true, expelEnclosingWhitespace: true },
  underline: { open: '<u>', close: '</u>', mixable: true, expelEnclosingWhitespace: true },
  highlight: { open: '==', close: '==', mixable: true, expelEnclosingWhitespace: true },
  strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
  code: {
    open(_state, _mark, parent, index) {
      return backticksFor(parent.child(index), -1);
    },
    close(_state, _mark, parent, index) {
      return backticksFor(parent.child(index - 1), 1);
    },
    escape: false,
  },
};

function backticksFor(node, side) {
  const ticks = /`+/g;
  let len = 0;
  let m;
  if (node.isText) while ((m = ticks.exec(node.text))) len = Math.max(len, m[0].length);
  let result = len > 0 && side > 0 ? ' `' : '`';
  for (let i = 0; i < len; i++) result += '`';
  if (len > 0 && side < 0) result += ' ';
  return result;
}

/** Cria o conversor para o esquema do editor. */
export function createMarkdown(schema) {
  const parser = new MarkdownParser(schema, createTokenizer(), PARSE_TOKENS);
  const serializer = new MarkdownSerializer(SERIALIZE_NODES, SERIALIZE_MARKS);

  return {
    /** Documento do editor → texto Markdown. */
    toMarkdown(doc) {
      // Folha vazia: arquivo vazio, e não um "&nbsp;" sozinho.
      if (doc.childCount === 1 && doc.firstChild.type.name === 'paragraph' && doc.firstChild.childCount === 0) return '';
      return serializer.serialize(doc, { tightLists: true, hardBreakNodeName: 'hardBreak' });
    },
    /** Texto Markdown → documento do editor. */
    fromMarkdown(text) {
      return parser.parse(String(text || '').replace(/\r\n?/g, '\n'));
    },
  };
}
