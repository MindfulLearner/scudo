// Prove di Scudo con Playwright: npm install, npx playwright install chromium, npm test
// Tutto gira in locale: le richieste verso l'esterno ricevono una risposta finta.
const fs = require('fs'), http = require('http'), os = require('os'), path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const assert = require('assert/strict');
const { chromium } = require('playwright');

const codice = fs.readFileSync(path.join(__dirname, '..', 'scudo.user.js'), 'utf8');
const filtri = fs.mkdtempSync(path.join(os.tmpdir(), 'scudo-'));
const aspetta = (ms) => new Promise((ok) => setTimeout(ok, ms));
const prove = {};
let browser, porta, base;

const server = http.createServer((req, res) => {
  const p = path.posix.normalize(new URL(req.url, 'http://x').pathname);
  const file = p.startsWith('/scudo/') ? path.join(filtri, p.slice(7)) : path.join(__dirname, p);
  fs.readFile(file, 'utf8', (e, t) => {
    res.writeHead(e ? 404 : 200, { 'content-type': file.endsWith('.html') ? 'text/html' : 'text/plain' });
    res.end(e ? '' : t.replaceAll(':8731', ':' + porta));
  });
});

// carica lo script come fa Tampermonkey: nel mondo della pagina, con le funzioni GM_ finte
async function apri(pagina, { valori = {}, lingua = 'en-US', corpo } = {}) {
  const context = await browser.newContext({ locale: lingua, viewport: { width: 1280, height: 720 } });
  const chieste = [];
  await context.route((u) => !['localhost', '127.0.0.1'].includes(u.hostname), (r) => {
    if (corpo && r.request().isNavigationRequest() && r.request().url() === pagina) return r.fulfill({ contentType: 'text/html', body: corpo });
    return r.fulfill({ contentType: 'text/html', body: '' });
  });
  await context.exposeBinding('__gmx', async (_s, url) => {
    chieste.push(url);
    const r = await fetch(url);
    return { status: r.status, responseText: await r.text() };
  });
  await context.addInitScript({ content: `{
    const ombra = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (o) { return ombra.call(this, { ...o, mode: 'open' }); };
    const dati = Object.assign(${JSON.stringify(valori)}, JSON.parse(sessionStorage.getItem('__gm') || '{}'));
    window.GM_getValue = (k, d) => (k in dati ? dati[k] : d);
    window.GM_setValue = (k, v) => { dati[k] = v; sessionStorage.setItem('__gm', JSON.stringify(dati)); };
    window.menuScudo = {}; window.GM_registerMenuCommand = (n, f) => { window.menuScudo[n] = f; };
    window.GM_xmlhttpRequest = (o) => window.__gmx(o.url).then(o.onload, o.onerror);
    window.unsafeWindow = window;
    try {\n${codice}\n} catch (e) { window.erroreScudo = String(e); }
  }` });
  const p = await context.newPage();
  await p.goto(pagina.startsWith('/') ? base + pagina : pagina);
  await aspetta(700);
  assert.equal(await p.evaluate(() => window.erroreScudo), undefined);
  return { p, context, chieste };
}

prove['popup e pubblicità bloccati, avviso nella lingua del browser'] = async () => {
  for (const [lingua, testo, voce] of [['en-US', 'Popup blocked', 'Diagnostics'], ['it-IT', 'Popup bloccato', 'Diagnosi']]) {
    const { p, context, chieste } = await apri('/pages/popup.html', { lingua });
    await p.click('#apri');
    assert.equal(await p.locator('.t').textContent(), testo);
    assert.equal(context.pages().length, 1);
    assert.equal(await p.locator('#ad').isVisible(), false);
    assert.equal(await p.locator('#adf').isVisible(), false);
    assert.equal(await p.locator('#adf').getAttribute('src'), null, 'iframe pubblicitario mai caricato');
    assert.ok((await p.evaluate(() => Object.keys(menuScudo))).some((m) => m.includes(voce)));
    assert.deepEqual(chieste, [], 'senza indirizzo dei filtri non parte nessuna richiesta');
  }
};

prove['avviso: chiudi, nascondi per 24 ore, mostra di nuovo'] = async () => {
  const { p, context } = await apri('/pages/popup.html');
  const vis = () => p.locator('.b').isVisible();
  await p.click('#apri'); assert.ok(await vis());
  await p.click('.x'); assert.ok(!(await vis()));
  await p.click('#apri'); assert.ok(await vis());
  await p.getByText('Hide for 24 hours').click();
  await p.click('#apri'); assert.ok(!(await vis()));
  assert.equal(context.pages().length, 1);
  await p.reload(); await aspetta(500);
  await Promise.all([p.waitForNavigation(), p.evaluate(() => menuScudo[Object.keys(menuScudo).find((m) => m.includes('Show notices again'))]())]);
  await aspetta(300);
  await p.click('#apri'); assert.ok(await vis());
};

prove['cookie, newsletter, video che seguono e notifiche'] = async () => {
  const { p } = await apri('/pages/fastidi.html');
  await aspetta(800);
  assert.equal(await p.evaluate(() => window.rifiutato), 1);
  assert.equal(await p.evaluate(() => window.notifiche), 'denied');
  for (const id of ['#nl', '#fv']) assert.equal(await p.locator(id).isVisible(), false, id);
  assert.equal(await p.evaluate(() => getComputedStyle(document.body).overflowY), 'auto');
};

prove['cookie: il bottone non viene premuto all infinito'] = async () => {
  const { p } = await apri('/pages/cookie-nascosto.html');
  await aspetta(2300);
  assert.deepEqual(await p.evaluate(() => [window.clic, window.clicSordo]), [1, 2]);
};

prove['canvas a tutto schermo resta, velo invisibile tolto'] = async () => {
  const { p } = await apri('/pages/canvas.html');
  await p.mouse.click(300, 300);
  assert.equal(await p.title(), 'click 1');
  await p.evaluate(() => window.mettiVelo());
  await p.mouse.click(300, 300);
  assert.equal(await p.locator('#velo').count(), 0);
};

prove['streaming: popup bloccati, il player parte'] = async () => {
  const { p, context } = await apri('/pages/streaming.html');
  const b = await p.locator('#player').boundingBox();
  for (let i = 0; i < 3; i++) { await p.mouse.click(b.x + 300, b.y + 175); await aspetta(300); }
  await p.click('#guarda'); await aspetta(300);
  assert.equal(context.pages().length, 1);
  assert.match(await p.frameLocator('#player').locator('#stato').textContent(), /parte/);
  await p.click('#legit'); await aspetta(400);
  assert.equal(context.pages().length, 2, 'il link vero si apre');
};

prove['tracker e link puliti senza filtri'] = async () => {
  const { p } = await apri('/pages/tracker.html?a=1&utm_source=x');
  assert.deepEqual(await p.evaluate(() => esiti), { noto: 'fermato', daiFiltri: 'passato', stesso: 'passato', normale: 'passato' });
  assert.ok(p.url().endsWith('?a=1'));
  await p.locator('#l').dispatchEvent('mousedown');
  assert.equal(await p.locator('#l').getAttribute('href'), 'https://example.org/p?id=7');
};

prove['filtri dal Pi-hole: impostati dal menu, poi usati'] = async () => {
  fs.writeFileSync(path.join(filtri, 'lista.txt'), ['||tracker-di-prova.example^', '##.banner-di-prova', '##.permesso-qui',
    'sito.example##.solo-qui', 'sito.example#@#.permesso-qui'].join('\n'));
  // senza await il server di questo processo non potrebbe rispondere allo script Python
  await promisify(execFile)('python3', ['-I', path.join(__dirname, '..', 'pihole', 'build_filters.py'), filtri, '--list', base + '/scudo/lista.txt']);
  const corpo = fs.readFileSync(path.join(__dirname, 'pages', 'tracker.html'), 'utf8');
  const { p, chieste } = await apri('http://sito.example/', { corpo });
  const voce = (inizio) => p.evaluate((x) => { menuScudo[Object.keys(menuScudo).find((m) => m.includes(x))](); }, inizio);
  p.once('dialog', (d) => d.accept(base + '/scudo/'));
  await Promise.all([p.waitForNavigation(), voce('Filters from your Pi-hole')]);
  await aspetta(700);
  await p.reload(); await aspetta(700); // al primo giro i filtri si stanno ancora scaricando
  assert.equal(await p.evaluate(() => esiti.daiFiltri), 'fermato');
  assert.equal(await p.evaluate(() => esiti.normale), 'passato');
  assert.equal(await p.locator('.banner-di-prova').isVisible(), false, 'regola generica');
  assert.equal(await p.locator('.solo-qui').isVisible(), false, 'regola del sito');
  assert.equal(await p.locator('.permesso-qui').isVisible(), true, 'eccezione del sito');
  assert.ok(chieste.length && chieste.every((u) => u.startsWith(base + '/scudo/')), chieste.join());
  p.once('dialog', (d) => d.accept(''));
  await Promise.all([p.waitForNavigation(), voce('Filters from your Pi-hole')]);
  await aspetta(500);
  assert.equal(await p.evaluate(() => esiti.daiFiltri), 'passato', 'spenti, non si usano più');
};

const scheda = (id, titolo, canale) => `<yt-lockup-view-model id="${id}"><h3>${titolo}</h3>
  <div class="ytContentMetadataViewModelMetadataRow">${canale}</div></yt-lockup-view-model>`;
const YOUTUBE = `<!doctype html><meta charset="utf-8"><title>YouTube</title>
  <style>body{margin:80px 20px}yt-lockup-view-model{display:block;width:320px;height:120px;margin:8px}</style>
  ${scheda('a', 'Arduino per tutti', 'Uno')}${scheda('b', 'Python basics', 'Uno')}${scheda('c', 'Linux da zero', 'Due')}${scheda('d', 'Ricetta', 'Cucina')}`;
const visibili = (p) => p.evaluate(() => ['a', 'b', 'c', 'd'].filter((i) => document.getElementById(i).offsetParent).join(''));

prove['YouTube: concentrazione spenta di base'] = async () => {
  const { p } = await apri('https://www.youtube.com/', { corpo: YOUTUBE });
  await aspetta(800);
  assert.equal(await visibili(p), 'abcd');
};

prove['YouTube: concentrazione, canale nascosto, annulla, parola, mostra'] = async () => {
  const { p } = await apri('https://www.youtube.com/', { corpo: YOUTUBE, valori: { fastidi: { concentrazione: true } } });
  await aspetta(800);
  assert.equal(await visibili(p), 'abc');
  await p.hover('#a'); await p.click('.no'); await p.click('.can');
  assert.equal(await visibili(p), 'c');
  await p.click('.m');
  assert.equal(await visibili(p), 'abc');
  await p.hover('#c'); await p.click('.no');
  await p.locator('.q input').fill('linux'); await p.keyboard.press('Enter');
  assert.equal(await visibili(p), 'ab');
  await aspetta(8300); await p.click('.m');
  assert.equal(await visibili(p), 'abcd');
};

(async () => {
  await new Promise((ok) => server.listen(0, ok));
  porta = server.address().port; base = 'http://localhost:' + porta;
  browser = await chromium.launch();
  // ogni prova ha il suo contesto: possono girare insieme
  const esiti = await Promise.allSettled(Object.values(prove).map((f) => f()));
  esiti.forEach((e, i) => console.log(e.status === 'fulfilled' ? 'ok ' : 'NO ', Object.keys(prove)[i], e.reason ? '\n' + e.reason.stack : ''));
  await browser.close(); server.close(); fs.rmSync(filtri, { recursive: true });
  process.exitCode = esiti.some((e) => e.status === 'rejected') ? 1 : 0;
})();
