'use strict';

const { login: fastshareLogin } = require('./fastshare');
const { login: webshareLogin } = require('./webshare');
const { parsePrefs, decodeConfig } = require('./stream-presenter');
const { seasonalPageCss } = require('./seasonal-theme');
const { ROW_GROUPS } = require('./browse-catalogs');
const { webshareEnabled, splitSources, addonPart } = require('./feature-flags');

const providersLabel = () => (webshareEnabled() ? 'FastShare + Webshare' : 'FastShare');

function esc(value) {
  return String(value || '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[c]);
}

// Viewer preferences from the configure form. A checkbox that is not ticked
// is missing from the body, so dedupe is stored explicitly as true/false and
// board rows as the list of hidden groups (rowsShown marks a form that had the
// row boxes; without it nothing is hidden, so new groups show up by default).
function prefsFromForm(body = {}) {
  const shown = body.rowsShown ? new Set([].concat(body.rows || [])) : null;
  const hideRows = shown ? ROW_GROUPS.map(group => group.id).filter(id => !shown.has(id)) : [];
  return parsePrefs({ ...body, dedupe: body.dedupe === '1' || body.dedupe === 'on', hideRows });
}

// A blank password keeps the saved one, as long as the username is the same,
// so settings can be changed from Stremio's gear button without retyping it.
function credentialsFromForm(body = {}, saved = {}) {
  const pick = (user, pass, savedUser, savedPass) => {
    const username = String(body[user] || '').trim();
    const typed = String(body[pass] || '');
    const keep = !typed && username && username === String(saved[savedUser] || '');
    return { username, password: keep ? String(saved[savedPass] || '') : typed };
  };
  return {
    fast: pick('username', 'password', 'username', 'password'),
    web: webshareEnabled()
      ? pick('webshareUsername', 'websharePassword', 'webshareUsername', 'websharePassword')
      : { username: '', password: '' }
  };
}

// What a saved token holds: the logins that worked, the viewer's preferences,
// and which addon part it installs (the sources addon stays the sources addon).
function savedConfig({ saved = {}, fastCreds, webCreds, fastAuth, webAuth, prefs }) {
  return {
    username: fastAuth.ok ? fastCreds.username : '',
    password: fastAuth.ok ? fastCreds.password : '',
    webshareUsername: webAuth.ok ? webCreds.username : '',
    websharePassword: webAuth.ok ? webCreds.password : '',
    ...prefs,
    ...(saved.part === 'sources' ? { part: 'sources' } : {})
  };
}

function select(name, current, options) {
  const items = options.map(([value, label]) =>
    `<option value="${esc(value)}"${String(value) === String(current) ? ' selected' : ''}>${esc(label)}</option>`);
  return `<select name="${name}">${items.join('')}</select>`;
}

// While split, each addon's page shows only what that addon uses: filters
// and card style in the sources addon, board rows in the main one. Saving
// keeps the settings the page did not show.
function prefsForPart(part, body = {}, saved = {}) {
  const fromForm = prefsFromForm(body);
  const before = parsePrefs(saved);
  if (part === 'rows') return { ...before, hideRows: fromForm.hideRows };
  if (part === 'sources') return { ...fromForm, hideRows: before.hideRows };
  return fromForm;
}

function settingsFields(saved = {}, part = 'all') {
  const prefs = parsePrefs(saved);
  const web = webshareEnabled();
  const filters = part === 'rows'
    ? `
          <p class="hint">Filtre a vzhľad zdrojov nastavíš v addone ⚡ FastShare zdroje – v Stremiu pri ňom klikni na ozubené koliesko.</p>`
    : `
          <h2>Zobrazenie a filtre</h2>
          <label>Vzhľad zdrojov</label>
          ${select('cardStyle', prefs.cardStyle, [
            ['compact', 'Prehľadný – ako Stream Cinema (Stremio)'],
            ['nuvio', 'Pôvodný – značky pre Nuvio badges']
          ])}
          <label>Jazyk</label>
          ${select('lang', prefs.lang, [
            ['all', 'Všetko'],
            ['czsk', 'Len CZ/SK – zvuk alebo titulky'],
            ['dub', 'Len CZ/SK zvuk (dabing)']
          ])}
          <label>Najvyššia kvalita</label>
          ${select('maxQuality', prefs.maxQuality, [
            ['any', 'Bez obmedzenia (aj 4K)'],
            ['1080p', 'Najviac 1080p'],
            ['720p', 'Najviac 720p']
          ])}
          <label>Najväčší súbor</label>
          ${select('maxSizeGB', prefs.maxSizeGB, [
            [0, 'Bez obmedzenia'], [2, 'Do 2 GB'], [5, 'Do 5 GB'], [10, 'Do 10 GB'], [20, 'Do 20 GB']
          ])}
          <label class="check"><input type="checkbox" name="dedupe" value="1"${prefs.dedupe ? ' checked' : ''}> ${web ? 'Rovnaký súbor na FastShare aj Webshare ukázať len raz' : 'Rovnaký súbor ukázať len raz'}</label>
          <p class="hint">Ak filtrom nevyhovie žiadny zdroj, zobrazia sa všetky, aby zoznam nebol prázdny.</p>`;
  const rows = part === 'sources'
    ? `
          <p class="hint">Riadky na hlavnej stránke nastavíš v hlavnom addone FastShare.</p>`
    : `
          <h2>Riadky na hlavnej stránke</h2>
          <input type="hidden" name="rowsShown" value="1">
          ${ROW_GROUPS.map(group => `<label class="check"><input type="checkbox" name="rows" value="${esc(group.id)}"${prefs.hideRows.includes(group.id) ? '' : ' checked'}> ${esc(group.label)}</label>`).join('\n          ')}
          <p class="hint">Každý riadok ukazuje len tituly, ktoré sú naozaj na tvojom ${web ? 'FastShare alebo Webshare' : 'FastShare'}. Po zmene addon v Stremiu nainštaluj znova.</p>`;
  return filters + rows;
}

function installConfigurator(runtime) {
  const app = runtime.app;
  if (!app?._router?.stack) return runtime;

  app._router.stack = app._router.stack.filter(layer => {
    if (!layer.route) return true;
    return layer.route.path !== '/configure';
  });

  function publicBaseUrl(req) {
    const forwarded = String(req.get('x-forwarded-proto') || '').split(',')[0].trim();
    const protocol = forwarded || req.protocol || 'https';
    const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    return host ? `${protocol}://${host}` : '';
  }

  function encodeConfig(value) {
    return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  }

  function page(body) {
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${providersLabel()} konfigurátor</title><link rel="icon" href="/logo.png"><style>body{font-family:Arial,sans-serif;max-width:760px;margin:40px auto;padding:0 16px;background:#111;color:#eee}h1{display:flex;align-items:center;gap:12px}h1 img{width:48px;height:48px;border-radius:10px}input,select,button{font-size:16px;padding:12px;border-radius:8px;border:1px solid #444;background:#222;color:#fff;width:100%;box-sizing:border-box;margin:8px 0}label{display:block;margin-top:10px;color:#bbb}label.check{display:flex;align-items:center;gap:10px;color:#eee}label.check input{width:auto;margin:0}button{background:#1976d2;cursor:pointer}.box{background:#1b1b1b;padding:18px;border-radius:12px;margin:12px 0}.warn{color:#ffd166}.ok{color:#8ee59b}.bad{color:#ff8f8f}.hint{color:#999;font-size:14px}textarea{width:100%;min-height:96px;background:#0b0b0b;color:#9cdcfe;border:1px solid #444;border-radius:8px;padding:10px;box-sizing:border-box}a{color:#8ab4ff;display:inline-block;margin:8px 0}${seasonalPageCss()}</style></head><body>${body}</body></html>`;
  }

  // While split, the main addon's settings page installs the sources addon
  // from the saved token, so no password has to be typed again.
  function sourcesBox(saved, hasSaved, baseUrl) {
    if (!splitSources() || !hasSaved || saved.part === 'sources' || !baseUrl) return '';
    const { webshareUsername, websharePassword, ...withoutWebshare } = saved;
    const cfg = webshareEnabled() ? saved : withoutWebshare;
    const url = `${baseUrl}/${encodeConfig({ ...cfg, part: 'sources' })}/manifest.json`;
    return `
      <div class="box">
        <h2>⚡ FastShare zdroje</h2>
        <p>Zdroje k filmom a seriálom dáva samostatný addon. Stremio ho zaradí za doplnky nainštalované pred ním, napríklad za Stream Cinema. Tento addon si nechá riadky na hlavnej stránke a TV.</p>
        <a href="${esc(`stremio://${url.replace(/^https?:\/\//, '')}`)}">Nainštalovať ⚡ FastShare zdroje</a>
        <p class="hint">Ak tlačidlo nefunguje (napríklad Stremio Web alebo Nuvio), skopíruj túto adresu a vlož ju do vyhľadávania doplnkov:</p>
        <textarea readonly onclick="this.select()">${esc(url)}</textarea>
      </div>`;
  }

  function form(saved = {}, existingToken = '', baseUrl = '') {
    const hasSaved = Boolean(existingToken);
    const passHint = hasSaved ? 'nechaj prázdne = ponechať uložené heslo' : '';
    const web = webshareEnabled();
    return page(`
      <h1><img src="/logo.png" alt="">${saved.part === 'sources' ? '⚡ FastShare zdroje' : providersLabel()}</h1>${sourcesBox(saved, hasSaved, baseUrl)}
      <div class="box">
        <p>${hasSaved
          ? 'Uprav nastavenia. Heslá nemusíš zadávať znova, ak meno ostáva rovnaké.'
          : web ? 'Vyplň prihlásenie pre jednu alebo obe služby. Pred vytvorením manifestu server prihlásenie otestuje.' : 'Vyplň prihlásenie k FastShare. Pred vytvorením manifestu ho server otestuje.'}</p>
        <form method="post" action="/configure">
          ${hasSaved ? `<input type="hidden" name="existing" value="${esc(existingToken)}">` : ''}
          <h2>⚡ FastShare</h2>
          <input name="username" placeholder="FastShare username" autocomplete="username" value="${esc(saved.username)}">
          <input name="password" type="password" placeholder="FastShare password${passHint ? ` (${passHint})` : ''}" autocomplete="current-password">
          ${web ? `<h2>🌐 Webshare</h2>
          <input name="webshareUsername" placeholder="Webshare username alebo e-mail" autocomplete="username" value="${esc(saved.webshareUsername)}">
          <input name="websharePassword" type="password" placeholder="Webshare password${passHint ? ` (${passHint})` : ''}" autocomplete="current-password">` : ''}
          ${settingsFields(saved, addonPart(saved))}
          <button type="submit">Otestovať účty a vygenerovať manifest</button>
        </form>
        <p class="warn">Vygenerovanú URL nezdieľaj verejne. Obsahuje zakódované prihlasovacie údaje.</p>
      </div>`);
  }

  app.get('/configure', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.type('html').send(form());
  });

  // Stremio's gear button opens <addon>/<config>/configure.
  app.get('/:config/configure', (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    const saved = decodeConfig(req.params.config);
    res.type('html').send(form(saved, saved && Object.keys(saved).length ? req.params.config : '', publicBaseUrl(req)));
  });

  app.post('/configure', async (req, res) => {
    const saved = req.body.existing ? decodeConfig(req.body.existing) : {};
    const { fast: fastCreds, web: webCreds } = credentialsFromForm(req.body, saved);
    const part = addonPart(saved);
    const prefs = prefsForPart(part, req.body, saved);
    const fastConfigured = Boolean(fastCreds.username && fastCreds.password);
    const webConfigured = Boolean(webCreds.username && webCreds.password);

    if (!fastConfigured && !webConfigured) {
      res.status(400).type('html').send(page(`
        <h1>Chýbajú prihlasovacie údaje</h1>
        <div class="box"><p class="warn">${webshareEnabled() ? 'Vyplň kompletné prihlásenie aspoň pre FastShare alebo Webshare.' : 'Vyplň meno aj heslo k FastShare.'}</p><a href="/configure">Späť na konfigurátor</a></div>`));
      return;
    }

    const [fastAuth, webAuth] = await Promise.all([
      fastConfigured ? fastshareLogin(fastCreds) : Promise.resolve({ ok: false, error: 'nezadané' }),
      webConfigured ? webshareLogin(webCreds) : Promise.resolve({ ok: false, error: 'nezadané' })
    ]);

    if (!fastAuth.ok && !webAuth.ok) {
      res.status(401).type('html').send(page(`
        <h1>Prihlásenie zlyhalo</h1>
        <div class="box">
          <p class="bad"><b>FastShare:</b> ${esc(fastAuth.error || 'prihlásenie zlyhalo')}</p>
          ${webshareEnabled() ? `<p class="bad"><b>Webshare:</b> ${esc(webAuth.error || 'prihlásenie zlyhalo')}</p>` : ''}
          <p>Manifest som nevytvoril, pretože by vracal prázdne streamy a katalógy.</p>
          <a href="/configure">Opraviť prihlásenie</a>
        </div>`));
      return;
    }

    const config = savedConfig({ saved, fastCreds, webCreds, fastAuth, webAuth, prefs });
    const token = encodeConfig(config);
    // Reinstalling the main addon puts it at the end of Stremio's list.
    const rowsNote = part === 'rows' ? `
        <p class="warn">Pri inštalácii s novou adresou sa tento addon v Stremiu presunie na koniec. Jeho riadky budú potom pod riadkami doplnkov nainštalovaných pred ním (napríklad Stream Cinema). Ak to nechceš, novú adresu neinštaluj.</p>` : '';
    const sourcesAgain = part === 'rows' ? `${sourcesBox(config, true, publicBaseUrl(req))}
      <p class="hint">Ak si zmenil heslo, nainštaluj znova aj ⚡ FastShare zdroje a starú verziu odinštaluj.</p>` : '';
    const manifestUrl = `${publicBaseUrl(req)}/${token}/manifest.json`;
    const stremioUrl = `stremio://${manifestUrl.replace(/^https?:\/\//, '')}`;
    const fastStatus = fastConfigured
      ? (fastAuth.ok ? '<span class="ok">OK</span>' : `<span class="bad">NEFUNGUJE – ${esc(fastAuth.error || '')}</span>`)
      : '<span class="warn">nezadané</span>';
    const webStatus = webConfigured
      ? (webAuth.ok ? '<span class="ok">OK</span>' : `<span class="bad">NEFUNGUJE – ${esc(webAuth.error || '')}</span>`)
      : '<span class="warn">nezadané</span>';

    res.set('Cache-Control', 'private, no-store');
    res.type('html').send(page(`
      <h1><img src="/logo.png" alt="">Manifest je pripravený</h1>
      <div class="box">
        <p><b>⚡ FastShare:</b> ${fastStatus}</p>
        ${webshareEnabled() ? `<p><b>🌐 Webshare:</b> ${webStatus}</p>` : ''}
        <p class="ok"><b>Manifest obsahuje iba providery, ktorým prihlásenie prešlo.</b></p>
        <p class="hint">Pri zmene nastavení Stremio addon nainštaluje znova s novou adresou. Starú verziu v Stremiu potom odinštaluj.</p>
        <textarea readonly onclick="this.select()">${esc(manifestUrl)}</textarea>
        <a href="${esc(stremioUrl)}">Nainštalovať do Stremia</a><br>
        <a href="${esc(manifestUrl)}" target="_blank">Otvoriť manifest JSON</a><br>
        <a href="/configure">Vygenerovať iný manifest</a>${rowsNote}
      </div>${sourcesAgain}`));
  });

  return runtime;
}

module.exports = installConfigurator;
module.exports.prefsFromForm = prefsFromForm;
module.exports.credentialsFromForm = credentialsFromForm;
module.exports.settingsFields = settingsFields;
module.exports.savedConfig = savedConfig;
module.exports.prefsForPart = prefsForPart;
