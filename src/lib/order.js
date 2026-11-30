// Ordem das folhas dentro de um caderno.

export const SORTS = [
  { id: 'manual', label: 'Minha ordem' },
  { id: 'alfabetica', label: 'Alfabética' },
  { id: 'editada', label: 'Última editada' },
];

const byCreated = (a, b) => (a.createdAt || '').localeCompare(b.createdAt || '');
const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

/** Folhas do caderno na ordem escolhida para ele. */
export function orderPages(nb) {
  const pages = [...nb.pages];
  if (nb.sort === 'alfabetica') {
    // Folhas sem assunto vão para o fim.
    return pages.sort((a, b) => {
      const ta = (a.title || '').trim();
      const tb = (b.title || '').trim();
      if (!ta !== !tb) return ta ? -1 : 1;
      return collator.compare(ta, tb) || byCreated(a, b);
    });
  }
  if (nb.sort === 'editada') {
    return pages.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '') || byCreated(a, b));
  }
  // Minha ordem: a lista salva no caderno. Folhas que não estão nela (novas, ou vindas de
  // outro computador pelo iCloud) entram no fim, pela data de criação.
  const position = new Map((nb.pageOrder || []).map((id, i) => [id, i]));
  return pages.sort((a, b) => {
    const pa = position.has(a.id) ? position.get(a.id) : Infinity;
    const pb = position.has(b.id) ? position.get(b.id) : Infinity;
    return pa === pb ? byCreated(a, b) : pa - pb;
  });
}

/**
 * Tira a folha `pageId` da lista `ids` e a coloca antes de `beforeId`
 * (ou no fim, se `beforeId` for null). Devolve uma lista nova.
 */
export function moveBefore(ids, pageId, beforeId) {
  const rest = ids.filter((id) => id !== pageId);
  const at = beforeId ? rest.indexOf(beforeId) : -1;
  if (at === -1) rest.push(pageId);
  else rest.splice(at, 0, pageId);
  return rest;
}
