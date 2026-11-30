// O que existe dentro de uma folha (títulos, listas, marca-texto, tab…).
// Usado pelo editor e pela conversão para Markdown, para os dois concordarem sempre.
import { Node, getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Highlight from '@tiptap/extension-highlight';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';

// Tecla Tab: insere um espaço de tabulação onde o cursor está, como numa máquina de escrever.
// Fica salvo no HTML como <span data-tab>, para não se perder ao abrir a folha de novo.
// Nas listas, Tab continua criando subitem (as listas tratam a tecla antes daqui).
export const TabChar = Node.create({
  name: 'tab',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: false,
  priority: 50,
  parseHTML: () => [{ tag: 'span[data-tab]' }],
  renderHTML: () => ['span', { 'data-tab': '', class: 'tab' }, '\t'],
  renderText: () => '\t',
  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        editor.commands.insertContent({ type: this.name });
        return true; // não deixa o Tab tirar o foco do texto
      },
      'Shift-Tab': ({ editor }) => {
        const { empty, $from } = editor.state.selection;
        if (empty && $from.nodeBefore?.type.name === this.name) {
          editor.commands.deleteRange({ from: $from.pos - 1, to: $from.pos });
        }
        return true;
      },
    };
  },
});

export const EXTENSIONS = [
  StarterKit.configure({ heading: { levels: [2, 3] } }),
  Underline,
  Highlight,
  TaskList,
  TaskItem.configure({ nested: true }),
  TabChar,
];

let schema = null;
export function pageSchema() {
  if (!schema) schema = getSchema(EXTENSIONS);
  return schema;
}
