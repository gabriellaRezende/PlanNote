// Aviso de nova versão.
//
// O PlanNote não se atualiza sozinho: no Mac isso exigiria o certificado pago da Apple.
// Em vez disso, ele pergunta ao GitHub qual é a última versão publicada e, se for mais nova,
// a interface mostra um aviso com um botão que abre a página de download.
//
// A consulta não envia nada sobre a pessoa: é a mesma página pública de Releases.

// Repositório de onde saem as versões (o mesmo do package.json).
const REPO = 'gabriellaRezende/PlanNote';
const API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const RELEASES_PREFIX = `https://github.com/${REPO}/releases/`;

/** "v0.2.0" ou "0.2.0" → [0, 2, 0]. Devolve null se não for uma versão. */
function parseVersion(text) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text || '').trim());
  return m ? m.slice(1).map(Number) : null;
}

/** true se `latest` for uma versão mais nova que `current`. */
function isNewer(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

/**
 * Consulta a última versão publicada. Devolve { version, url } quando há versão nova,
 * ou null (sem versão nova, sem internet, GitHub fora do ar…). Nunca lança erro.
 */
async function checkForUpdate(currentVersion, fetchFn) {
  try {
    const res = await fetchFn(API_URL, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'PlanNote' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const release = await res.json();
    if (release.draft || release.prerelease) return null;
    const version = String(release.tag_name || '').replace(/^v/, '');
    if (!isNewer(version, currentVersion)) return null;
    // Só abre links da página de Releases do próprio PlanNote.
    const url =
      typeof release.html_url === 'string' && release.html_url.startsWith(RELEASES_PREFIX)
        ? release.html_url
        : `${RELEASES_PREFIX}latest`;
    return { version, url };
  } catch {
    return null;
  }
}

module.exports = { checkForUpdate, isNewer, parseVersion };
