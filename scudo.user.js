// ==UserScript==
// @name         Scudo
// @namespace    https://github.com/MindfulLearner/scudo
// @version      1.0.0
// @description  Blocks popups, popunders, click hijacking, ads, trackers, cookie banners and other annoyances. Collects no data.
// @description:it Blocca popup, popunder, click rubati, pubblicità, tracker, cookie banner e altri fastidi. Non raccoglie dati.
// @license      GPL-3.0-or-later
// @homepageURL  https://github.com/MindfulLearner/scudo
// @supportURL   https://github.com/MindfulLearner/scudo/issues
// @updateURL    https://raw.githubusercontent.com/MindfulLearner/scudo/main/scudo.user.js
// @downloadURL  https://raw.githubusercontent.com/MindfulLearner/scudo/main/scudo.user.js
// @match        *://*/*
// @run-at       document-start
// @grant        unsafeWindow
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @sandbox      JavaScript
// ==/UserScript==

/*
 * Regole di sicurezza:
 * 1. Di base lo script non si collega a nessun server. Se imposti l'indirizzo dei filtri (il tuo Pi-hole),
 *    scarica solo quei file: nessuna password, nessun dato mandato.
 * 2. Per i popup guarda solo l'indirizzo e l'elemento cliccato. Testi della pagina e titoli dei video servono
 *    solo a riconoscere banner e argomenti: non vengono salvati né mandati.
 * 3. Impostazioni e statistiche stanno nello storage di Tampermonkey, non nel sito.
 */
(function () {
  'use strict';

  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const HOST = location.hostname.replace(/^www\./, '');
  // testi in italiano se il browser è in italiano, altrimenti in inglese
  const IT = /^it\b/i.test(navigator.language || '');
  const L = (it, en) => (IT ? it : en);

  // ---------- impostazioni ----------
  const get = (k, d) => { try { return GM_getValue(k, d); } catch (e) { return d; } };
  const set = (k, v) => { try { GM_setValue(k, v); } catch (e) {} };
  const pausa = get('pausa', []);          // siti dove lo scudo è spento
  const popupOk = get('popupOk', []);      // siti dove i popup sono permessi
  const F = Object.assign({ cookie: true, notifiche: true, newsletter: true, video: true, autoplay: true, youtube: true, tracker: true, link: true, concentrazione: false },
    get('fastidi', {}));
  const attivo = (k) => F[k] !== false;
  // modalità concentrazione: argomenti e parole escluse di partenza, si cambiano dal menu
  const ESCLUSI_BASE = '';
  const TEMI_BASE = 'programmazion, programming, coding, software, python, linux, elettronic, electronic, arduino, scien, matematic, math, storia, history, documentar';
  // a document-start la pagina a volte non ha ancora <html>: aspetta che ci sia
  function quandoPronto(fn) {
    if (document.documentElement) return fn();
    const mo = new MutationObserver(() => { if (document.documentElement) { mo.disconnect(); fn(); } });
    mo.observe(document, { childList: true });
  }

  // ---------- statistiche personali (spente di base, restano solo in Tampermonkey) ----------
  // Leggere: conta in memoria e salva al massimo ogni 5 secondi o quando chiudi la scheda.
  const qui = {}; // contatori di questa pagina, per la diagnosi
  const statsOn = get('statsOn', false);
  let inSospeso = {}, salvaTimer = 0;
  function conta(cat) {
    qui[cat] = (qui[cat] || 0) + 1;
    if (!statsOn) return;
    inSospeso[cat] = (inSospeso[cat] || 0) + 1;
    if (!salvaTimer) salvaTimer = setTimeout(salvaStats, 5000);
  }
  function salvaStats() {
    clearTimeout(salvaTimer); salvaTimer = 0;
    const nuovi = inSospeso; inSospeso = {};
    if (!Object.keys(nuovi).length) return;
    const st = get('stats', null) || { dal: new Date().toISOString().slice(0, 10), tot: {}, siti: {}, giorni: {} };
    const oggi = new Date().toISOString().slice(0, 10);
    let somma = 0;
    for (const [k, n] of Object.entries(nuovi)) { st.tot[k] = (st.tot[k] || 0) + n; somma += n; }
    st.siti[HOST] = (st.siti[HOST] || 0) + somma;
    st.giorni[oggi] = (st.giorni[oggi] || 0) + somma;
    // tieni solo i 30 siti più "fastidiosi" e gli ultimi 14 giorni
    st.siti = Object.fromEntries(Object.entries(st.siti).sort((a, b) => b[1] - a[1]).slice(0, 30));
    st.giorni = Object.fromEntries(Object.entries(st.giorni).sort().slice(-14));
    set('stats', st);
  }
  if (statsOn) addEventListener('pagehide', salvaStats);

  // siti che non vanno mai toccati dai filtri di rete
  const SITI_SICURI = ['google.com', 'google.it', 'youtube.com', 'googlevideo.com', 'ytimg.com', 'gstatic.com', 'googleapis.com',
    'googleusercontent.com', 'apple.com', 'icloud.com', 'microsoft.com', 'live.com', 'office.com', 'microsoftonline.com',
    'github.com', 'githubusercontent.com', 'cloudflare.com', 'amazon.com', 'amazon.it', 'paypal.com', 'facebook.com',
    'instagram.com', 'whatsapp.com', 'claude.ai', 'anthropic.com', 'openai.com', 'chatgpt.com', 'wikipedia.org',
    'discord.com', 'spotify.com', 'netflix.com', 'twitch.tv', 'reddit.com', 'x.com', 'twitter.com', 'linkedin.com'];
  const baseDi = (h) => {
    const p = h.split('.');
    if (p.length <= 2) return h;
    const n = ['co', 'com', 'org', 'net', 'gov', 'ac', 'edu'].includes(p[p.length - 2]) ? 3 : 2;
    return p.slice(-n).join('.');
  };
  if (pausa.includes(HOST)) { menu(); return; }

  // ---------- popup dentro gli iframe (player dei siti di streaming) ----------
  // Qui gira solo la parte popup, leggera: niente menu, filtri o statistiche.
  const IN_FRAME = (() => { try { return W.top !== W.self; } catch (e) { return true; } })();
  if (IN_FRAME) {
    const openF = W.open;
    let clickF = 0;
    W.document.addEventListener('click', (e) => { if (e.isTrusted) clickF = Date.now(); }, true);
    const bloccaF = (u) => {
      if (!u || u === 'about:blank') return true;
      let h = '';
      try { h = new URL(u, location.href).hostname; } catch (e) { return true; }
      if (baseDi(h) === baseDi(location.hostname)) return Date.now() - clickF > 1000; // stesso player: solo col tuo click
      return true; // un player non ha motivo di aprire altri siti
    };
    const diAlTop = (u) => { try { W.top.postMessage({ __scudo: 'popup', url: String(u || '') }, '*'); } catch (e) {} };
    const apriF = function (u, n, o) {
      const x = u == null ? '' : String(u);
      if (bloccaF(x)) { diAlTop(x); return finto(); }
      return openF.call(W, u, n, o);
    };
    W.open = apriF;
    copriIframe(apriF);
    const clickA = W.HTMLAnchorElement.prototype.click;
    W.HTMLAnchorElement.prototype.click = function () {
      if (/^_(blank|top|parent)$/.test(this.target) && bloccaF(this.href)) { diAlTop(this.href); return; }
      return clickA.call(this);
    };
    W.document.addEventListener('click', (e) => {
      const a = e.target && e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      const fuori = !/^_(self)?$/.test(a.target || '_self');
      if ((!e.isTrusted && fuori && bloccaF(a.href)) || (e.isTrusted && trappola(a))) {
        e.preventDefault(); e.stopImmediatePropagation();
        a.style.setProperty('pointer-events', 'none', 'important'); // il prossimo click va al player
        diAlTop(a.href);
      }
    }, true);
    const subF = W.HTMLFormElement.prototype.submit, rsubF = W.HTMLFormElement.prototype.requestSubmit;
    W.HTMLFormElement.prototype.submit = function () { if (/^_(blank|top|parent)$/.test(this.target) && bloccaF(this.action)) { diAlTop(this.action); return; } return subF.call(this); };
    if (rsubF) W.HTMLFormElement.prototype.requestSubmit = function () { if (/^_(blank|top|parent)$/.test(this.target) && bloccaF(this.action)) { diAlTop(this.action); return; } return rsubF.apply(this, arguments); };
    return;
  }

  // ---------- 0. filtri EasyList dal tuo Pi-hole (facoltativi) ----------
  // Li prepara pihole/build_filters.py. Senza indirizzo impostato questa parte non fa niente.
  const FILTRI_URL = get('filtriUrl', '');
  const fnv = (t) => {
    let h = 0x811c9dc5;
    for (const b of new TextEncoder().encode(t)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
    return h;
  };
  // alcuni siti sovrascrivono CSS.escape: usiamo il nostro
  const escCss = (t) => t.replace(/[^\w-]/g, (c) => '\\' + c).replace(/^(-?)(\d)/, (m0, a, d) => a + '\\3' + d + ' ');
  const cssLista = document.createElement('style');
  let foglio = null;
  function regola(sels) {
    // a gruppi: se un selettore non piace al browser, cade solo quel gruppo e poi uno per uno
    quandoPronto(() => {
      if (!cssLista.isConnected) { (document.head || document.documentElement).appendChild(cssLista); foglio = cssLista.sheet; }
      for (let i = 0; i < sels.length; i += 100) {
        const g = sels.slice(i, i + 100);
        try { foglio.insertRule(g.join(',') + '{display:none!important}', foglio.cssRules.length); }
        catch (e) { for (const x of g) { try { foglio.insertRule(x + '{display:none!important}', foglio.cssRules.length); } catch (e2) {} } }
      }
    });
  }
  function scaricaFiltro(percorso) {
    return new Promise((ok) => GM_xmlhttpRequest({
      method: 'GET', url: FILTRI_URL + percorso, timeout: 8000,
      onload: (r) => ok(r.status === 200 ? r.responseText : null), onerror: () => ok(null), ontimeout: () => ok(null),
    }));
  }
  async function aggiornaFiltri() {
    if (Date.now() - get('fControllo', 0) < 12 * 3600e3 && get('fBase', null)) return;
    set('fControllo', Date.now());
    const ver = ((await scaricaFiltro('/versione.txt')) || '').trim();
    if (!ver || ver === get('fVer', '')) return;
    const base = await scaricaFiltro('/base.json');
    if (!base) return;
    set('fBase', JSON.parse(base)); set('fVer', ver); set('fSiti', {});
  }
  async function secchio(n) {
    const cache = get('fSiti', {});
    if (cache[n]) return cache[n].d;
    const t = await scaricaFiltro('/siti/' + n + '.json');
    if (!t) return {};
    const d = JSON.parse(t);
    cache[n] = { d, t: Date.now() };
    const tieni = Object.entries(cache).sort((a, b) => b[1].t - a[1].t).slice(0, 30);
    set('fSiti', Object.fromEntries(tieni));
    return d;
  }
  async function filtriEstetici() {
    await aggiornaFiltri();
    const base = get('fBase', null);
    if (!base) return;
    // regole e eccezioni del sito (anche dei domini padre: www.x.it -> x.it)
    const parti = location.hostname.split('.');
    const nomi = [];
    for (let i = 0; i < parti.length - 1; i++) nomi.push(parti.slice(i).join('.'));
    const sito = [], no = new Set();
    for (const n of nomi) {
      const d = await secchio(fnv(n) % 512);
      if (d[n]) sito.push(...d[n]);
      if (d['!' + n]) d['!' + n].forEach((x) => no.add(x));
    }
    regola(base.complessi.filter((x) => !no.has(x)).concat(sito.filter((x) => !no.has(x))));
    // regole semplici (.classe / #id): solo quelle che la pagina usa davvero, via filtro di Bloom
    const { m, k } = base.bloom;
    const bits = Uint8Array.from(atob(base.bloom.bits), (c) => c.charCodeAt(0));
    const dentro = (t) => {
      const h1 = fnv(t), h2 = (fnv(t + '#') | 1) >>> 0;
      for (let i = 0; i < k; i++) { const j = (h1 + i * h2) % m; if (!(bits[j >> 3] & (1 << (j & 7)))) return false; }
      return true;
    };
    const visti = new Set();
    const guarda = (radice) => {
      const nuovi = [];
      const els = radice.querySelectorAll ? [radice, ...radice.querySelectorAll('[class],[id]')] : [];
      for (const el of els) {
        if (!(el instanceof Element)) continue;
        if (el.id && !visti.has('#' + el.id)) { visti.add('#' + el.id); if (dentro('#' + el.id) && !no.has('#' + el.id)) nuovi.push('#' + escCss(el.id)); }
        for (const c of el.classList) {
          if (visti.has('.' + c)) continue;
          visti.add('.' + c);
          if (dentro('.' + c) && !no.has('.' + c)) nuovi.push('.' + escCss(c));
        }
      }
      if (nuovi.length) regola(nuovi);
    };
    let attesa = [], t = 0;
    const giro = () => { t = 0; const a = attesa; attesa = []; a.forEach(guarda); };
    quandoPronto(() => {
      guarda(document.documentElement);
      new MutationObserver((muts) => {
        for (const mu of muts) for (const n of mu.addedNodes) if (n.nodeType === 1) attesa.push(n);
        if (!t) t = setTimeout(giro, 400);
      }).observe(document.documentElement, { childList: true, subtree: true });
    });
  }

  if (FILTRI_URL) filtriEstetici().catch((e) => console.warn('[Scudo] filtri', e));

  // ---------- 0b. tracker: ferma le chiamate che la pagina fa da sola ----------
  // fetch, XHR, sendBeacon, pixel, script e iframe aggiunti da script verso domini di
  // pubblicità/tracker: la lista breve qui sotto, più EasyList + EasyPrivacy se hai impostato i filtri.
  let bloomDom = null;
  const cacheTrk = new Map();
  function eTracker(url) {
    if (!attivo('tracker')) return false;
    let h;
    try { h = new URL(url, location.href).hostname.toLowerCase(); } catch (e) { return false; }
    if (!h || h === location.hostname) return false;
    if (cacheTrk.has(h)) return cacheTrk.get(h);
    let si = false;
    if (baseDi(h) !== baseDi(HOST) && !SITI_SICURI.includes(baseDi(h))) {
      if (AD_DOMINI.some((d) => h === d || h.endsWith('.' + d))) si = true;
      else {
        if (!bloomDom) {
          const b = (get('fBase', null) || {}).domini;
          bloomDom = b && FILTRI_URL ? { m: b.m, k: b.k, bits: Uint8Array.from(atob(b.bits), (c) => c.charCodeAt(0)) } : false;
        }
        if (bloomDom) {
          const p = h.split('.');
          for (let i = 0; i < p.length - 1 && !si; i++) {
            const t = p.slice(i).join('.');
            const h1 = fnv(t), h2 = (fnv(t + '#') | 1) >>> 0;
            let tutti = true;
            for (let j = 0; j < bloomDom.k; j++) { const x = (h1 + j * h2) % bloomDom.m; if (!(bloomDom.bits[x >> 3] & (1 << (x & 7)))) { tutti = false; break; } }
            si = tutti;
          }
        }
      }
    }
    cacheTrk.set(h, si);
    return si;
  }
  if (attivo('tracker')) {
    const fetchVero = W.fetch;
    W.fetch = function (input, init) {
      const u = typeof input === 'string' ? input : (input && input.url) || String(input);
      if (eTracker(u)) { conta('tracker'); return Promise.reject(new TypeError('Failed to fetch')); }
      return fetchVero.apply(this, arguments);
    };
    const xo = W.XMLHttpRequest.prototype.open, xs = W.XMLHttpRequest.prototype.send;
    W.XMLHttpRequest.prototype.open = function (m, u) { this.__scudo = eTracker(String(u)); return xo.apply(this, arguments); };
    W.XMLHttpRequest.prototype.send = function () {
      if (this.__scudo) {
        conta('tracker');
        setTimeout(() => { this.dispatchEvent(new Event('error')); this.dispatchEvent(new Event('loadend')); }, 0);
        return;
      }
      return xs.apply(this, arguments);
    };
    if (W.navigator.sendBeacon) {
      const sb = W.navigator.sendBeacon.bind(W.navigator);
      W.navigator.sendBeacon = function (u) { if (eTracker(String(u))) { conta('tracker'); return true; } return sb.apply(null, arguments); };
    }
    // pixel, script e iframe: blocca quando uno script imposta src
    for (const C of ['HTMLImageElement', 'HTMLScriptElement', 'HTMLIFrameElement']) {
      const d = Object.getOwnPropertyDescriptor(W[C].prototype, 'src');
      if (!d || !d.set) continue;
      Object.defineProperty(W[C].prototype, 'src', {
        configurable: true, enumerable: d.enumerable, get: d.get,
        set(v) { if (eTracker(String(v))) { conta('tracker'); this.style.setProperty('display', 'none', 'important'); return; } d.set.call(this, v); },
      });
    }
  }

  // ---------- 0c. link puliti: via utm_, fbclid, gclid & co. ----------
  const TRACCE = /^(utm_[a-z_]+|fbclid|gclid|gclsrc|dclid|gbraid|wbraid|msclkid|mc_eid|mc_cid|igshid|igsh|yclid|_hsenc|_hsmi|mkt_tok|oly_anon_id|oly_enc_id|vero_id|wickedid|twclid|ttclid|li_fat_id|epik|s_cid|_openstat|spm|scm)$/i;
  const TRACCE_SITO = { 'youtube.com': ['si', 'pp', 'feature'], 'youtu.be': ['si', 'feature'], 'spotify.com': ['si', 'context'], 'x.com': ['s', 't'], 'twitter.com': ['s', 't'], 'amazon.it': ['ref', 'ref_', 'tag', 'linkCode', 'pd_rd_r', 'pd_rd_w', 'pf_rd_r', 'pf_rd_p', 'content-id', 'psc'], 'amazon.com': ['ref', 'ref_', 'tag', 'linkCode', 'pd_rd_r', 'pd_rd_w', 'pf_rd_r', 'pf_rd_p', 'content-id', 'psc'] };
  function pulisciUrl(href) {
    try {
      const u = new URL(href, location.href);
      if (!/^https?:$/.test(u.protocol) || !u.search) return href;
      const extra = TRACCE_SITO[baseDi(u.hostname)] || [];
      let tolto = false;
      for (const k of [...u.searchParams.keys()]) if (TRACCE.test(k) || extra.includes(k)) { u.searchParams.delete(k); tolto = true; }
      return tolto ? u.toString() : href;
    } catch (e) { return href; }
  }
  if (attivo('link')) {
    const ora = pulisciUrl(location.href);
    if (ora !== location.href) { try { history.replaceState(history.state, '', ora); conta('link'); } catch (e) {} }
    const sistema = (e) => {
      const a = e.target && e.target.closest && e.target.closest('a[href]');
      if (!a) return;
      a.removeAttribute('ping');
      const n = pulisciUrl(a.href);
      if (n !== a.href) { a.href = n; conta('link'); }
    };
    // anche col tasto destro, così "copia link" copia quello pulito
    for (const ev of ['mousedown', 'contextmenu', 'auxclick', 'keydown']) W.document.addEventListener(ev, sistema, true);
  }

  // ---------- 1. pubblicità: domini e selettori ----------
  const AD_DOMINI = [
    'doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'adservice.google.com',
    'amazon-adsystem.com', 'adnxs.com', 'taboola.com', 'outbrain.com', 'criteo.com',
    'popads.net', 'popcash.net', 'propellerads.com', 'exoclick.com', 'juicyads.com',
    'adsterra.com', 'hilltopads.net', 'onclickads.net', 'adcash.com', 'mgid.com',
    'trafficjunky.net', 'clickadu.com', 'a-ads.com', 'revcontent.com'
  ];
  const isAd = (url) => {
    try {
      const h = new URL(url, location.href).hostname;
      return AD_DOMINI.some((d) => h === d || h.endsWith('.' + d)) || eTracker(url);
    } catch (e) { return false; }
  };

  const CSS = `
    ins.adsbygoogle, [id^="google_ads"], [id^="div-gpt-ad"], [data-ad-slot], [data-ad-client],
    iframe[src*="doubleclick"], iframe[src*="googlesyndication"], iframe[id^="google_ads"],
    .ad-banner, .adsbox, .ad-slot, .ad-container, .advertisement, .sponsored-ad,
    [class^="taboola"], [id^="taboola"], .OUTBRAIN, [id^="outbrain"],
    [aria-label="Advertisement"], [aria-label="Pubblicità"]
    { display: none !important; }`;
  function mettiCss() {
    const s = document.createElement('style');
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }
  quandoPronto(mettiCss);

  function pulisci(node) {
    if (!(node instanceof Element)) return;
    const els = node.matches('iframe,script,img,a') ? [node] : [];
    els.push(...node.querySelectorAll('iframe,script[src],img[src]'));
    for (const el of els) {
      const src = el.src || el.getAttribute('src') || '';
      if (src && isAd(src)) { el.remove(); conta('pubblicita'); }
    }
  }
  quandoPronto(() => new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) pulisci(n);
  }).observe(document.documentElement, { childList: true, subtree: true }));

  // ---------- 2. popup ----------
  const popupPermessi = popupOk.includes(HOST);
  const stessoSito = (url) => {
    try {
      const h = new URL(url, location.href).hostname.replace(/^www\./, '');
      return h === HOST || h.endsWith('.' + HOST) || HOST.endsWith('.' + h);
    } catch (e) { return false; }
  };
  let ultimoClickVero = 0;
  W.document.addEventListener('click', (e) => { if (e.isTrusted) ultimoClickVero = Date.now(); }, true);

  // decide se un'apertura va bloccata
  function daBloccare(url) {
    if (popupPermessi) return false;
    if (!url || url === 'about:blank') return true;       // popunder vuoti riempiti dopo
    if (isAd(url)) return true;
    if (stessoSito(url)) return Date.now() - ultimoClickVero > 1000; // stesso sito: solo con click vero
    return true;                                             // altro sito: blocca, chiedi tu
  }

  const openVero = W.open;
  W.open = function (url, nome, opz) {
    const u = url == null ? '' : String(url);
    if (daBloccare(u)) { avviso(u); return finto(); }
    return openVero.call(W, url, nome, opz);
  };
  copriIframe(W.open);
  // i frame (player) ci dicono cosa hanno bloccato: lo mostriamo qui
  W.addEventListener('message', (e) => { if (e.data && e.data.__scudo === 'popup' && !popupPermessi) avviso(e.data.url); });


  // Gli script pubblicitari creano un iframe vuoto e usano il SUO open() per scavalcare il nostro:
  // quando qualcuno prende la finestra di un iframe dello stesso sito/vuoto, le diamo il nostro open.
  function copriIframe(apri) {
    for (const prop of ['contentWindow', 'contentDocument']) {
      const d = Object.getOwnPropertyDescriptor(W.HTMLIFrameElement.prototype, prop);
      if (!d || !d.get) continue;
      Object.defineProperty(W.HTMLIFrameElement.prototype, prop, {
        configurable: true, enumerable: d.enumerable,
        get() {
          const v = d.get.call(this);
          try {
            const w = prop === 'contentWindow' ? v : v && v.defaultView;
            if (w && w.open !== apri) w.open = apri; // riesce solo se la finestra è accessibile (stesso sito o vuota)
          } catch (e) {}
          return v;
        },
      });
    }
  }

  // Link trappola: trasparente e vuoto, grande (sopra il player), verso un altro sito
  function trappola(a) {
    try {
      const h = new URL(a.href, location.href).hostname;
      if (!h || baseDi(h) === baseDi(location.hostname)) return false;
      if (a.textContent.trim() || a.querySelector('img,video,svg,canvas,picture')) return false;
      const r = a.getBoundingClientRect();
      if (r.width < 200 || r.height < 100) return false;
      const st = W.getComputedStyle(a);
      return st.backgroundColor === 'rgba(0, 0, 0, 0)' || parseFloat(st.opacity) < 0.1 || st.backgroundImage === 'none';
    } catch (e) { return false; }
  }

  // finta finestra: certi siti si rompono se open() restituisce null
  function finto() {
    const f = { closed: false, close() { this.closed = true; }, focus() {}, blur() {},
      document: { write() {}, open() {}, close() {} }, location: { href: '' } };
    return f;
  }

  // link aperti da script con a.click() o dispatchEvent finto
  const clickVero = W.HTMLAnchorElement.prototype.click;
  W.HTMLAnchorElement.prototype.click = function () {
    if (this.target === '_blank' && daBloccare(this.href)) { avviso(this.href); return; }
    return clickVero.call(this);
  };
  W.document.addEventListener('click', (e) => {
    const a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    // click finto (generato da script) verso un altro sito
    if (!e.isTrusted && a.target === '_blank' && daBloccare(a.href)) {
      e.preventDefault(); e.stopImmediatePropagation(); avviso(a.href); return;
    }
    // link trappola sopra il player (trasparente, vuoto, verso un altro sito)
    if (e.isTrusted && !popupPermessi && trappola(a)) {
      e.preventDefault(); e.stopImmediatePropagation();
      a.style.setProperty('pointer-events', 'none', 'important');
      avviso(a.href); return;
    }
    // link pubblicitari veri: cliccati, ma in pratica sono trappole
    if (isAd(a.href) && !popupPermessi) {
      e.preventDefault(); e.stopImmediatePropagation(); avviso(a.href);
    }
  }, true);

  // overlay invisibili sopra la pagina che rubano il click
  // (idea da AdGuard PopupBlocker, element-tests.ts: copre quasi tutta la vista,
  //  qualche antenato con z-index > 1000, nessun testo e nessuna immagine)
  function copreVista(el) {
    const r = el.getBoundingClientRect(), w = W.innerWidth, h = W.innerHeight;
    const vicino = (x, y, t) => Math.abs(x - y) < t;
    return vicino(r.left, 0, w / 16) && vicino(r.right, w, w / 16) && vicino(r.top, 0, h / 16) && vicino(r.bottom, h, h / 16);
  }
  function inAlto(el) {
    for (; el && el !== W.document.documentElement; el = el.parentElement) {
      const st = W.getComputedStyle(el);
      const z = parseInt(st.zIndex, 10);
      if ((st.position !== 'static' && z > 1000) || parseFloat(st.opacity) < 0.1) return true;
    }
    return false;
  }
  const vuoto = (el) => !el.textContent.trim() && !el.querySelector('img,video,canvas,iframe,svg');
  function eOverlay(el) {
    if (!(el instanceof W.HTMLElement) || el === W.document.body || el === W.document.documentElement) return false;
    // canvas/video/iframe sono contenuto (giochi, player): mai un velo
    if (/^(CANVAS|VIDEO|IFRAME|IMG|SVG)$/i.test(el.tagName)) return false;
    const st = W.getComputedStyle(el);
    if (st.position !== 'fixed' && st.position !== 'absolute') return false;
    if (!copreVista(el) || !vuoto(el)) return false;
    const trasparente = st.backgroundColor === 'rgba(0, 0, 0, 0)' || parseFloat(st.opacity) < 0.1;
    return trasparente || inAlto(el);
  }
  W.document.addEventListener('click', (e) => {
    if (!e.isTrusted || popupPermessi) return;
    if (eOverlay(e.target)) {
      e.preventDefault(); e.stopImmediatePropagation();
      e.target.remove();
      avviso('', L('Tolto un livello invisibile che rubava il click', 'Removed an invisible layer that was stealing your click'));
    }
  }, true);
  // dopo un click vero, guarda il centro dello schermo: link-overlay appena comparsi
  // (idea da overlay-link-observer.ts)
  W.addEventListener('mousedown', (e) => {
    if (!e.isTrusted || popupPermessi) return;
    setTimeout(() => {
      const el = W.document.elementFromPoint(W.innerWidth >> 1, W.innerHeight >> 1);
      const a = el && el.closest && el.closest('a[href]');
      if (a && !stessoSito(a.href) && eOverlay(a)) a.style.setProperty('pointer-events', 'none', 'important');
    }, 50);
  }, true);

  // form inviati da script in una nuova scheda verso un altro sito
  const submitVero = W.HTMLFormElement.prototype.submit;
  W.HTMLFormElement.prototype.submit = function () {
    if (this.target === '_blank' && daBloccare(this.action)) { avviso(this.action); return; }
    return submitVero.call(this);
  };
  const rsubVero = W.HTMLFormElement.prototype.requestSubmit;
  if (rsubVero) W.HTMLFormElement.prototype.requestSubmit = function () {
    if (this.target === '_blank' && daBloccare(this.action)) { avviso(this.action); return; }
    return rsubVero.apply(this, arguments);
  };

  // trucco popunder: popup bloccato, poi la pagina porta te sulla pubblicità.
  // Per 1 secondo dopo un blocco il browser chiede conferma prima di lasciare la pagina.
  // (idea da unload.ts)
  const chiediConferma = (e) => { e.preventDefault(); e.returnValue = ''; return ''; };
  let guardia = 0;
  function proteggiUscita() {
    W.addEventListener('beforeunload', chiediConferma);
    clearTimeout(guardia);
    guardia = setTimeout(() => W.removeEventListener('beforeunload', chiediConferma), 1000);
  }

  // ---------- 3. fastidi (come AdBlock Premium, scritto da zero) ----------

  // 3a. richieste "Consenti notifiche": rispondiamo noi "no" senza chiederti niente
  if (attivo('notifiche') && W.Notification) {
    try {
      W.Notification.requestPermission = function () {
        conta('notifiche');
        return Promise.resolve('denied');
      };
      Object.defineProperty(W.Notification, 'permission', { get: () => 'denied' });
    } catch (e) {}
    try {
      if (W.PushManager) W.PushManager.prototype.subscribe = () => Promise.reject(new DOMException(L('Bloccato da Scudo', 'Blocked by Scudo'), 'NotAllowedError'));
    } catch (e) {}
  }

  // 3b. video che partono da soli: solo quelli piccoli (non il video principale)
  if (attivo('autoplay')) {
    const playVero = W.HTMLMediaElement.prototype.play;
    W.HTMLMediaElement.prototype.play = function () {
      const attivazione = W.navigator.userActivation ? W.navigator.userActivation.isActive : true;
      const piccolo = this.tagName === 'VIDEO' && this.getBoundingClientRect().width < W.innerWidth * 0.5;
      if (!attivazione && piccolo && !this.dataset.scudoOk) {
        conta('autoplay');
        return Promise.resolve();
      }
      return playVero.apply(this, arguments);
    };
    // se lo clicchi tu, parte
    W.document.addEventListener('click', (e) => {
      const v = e.target && e.target.closest && e.target.closest('video');
      if (v && e.isTrusted) v.dataset.scudoOk = '1';
    }, true);
  }

  // 3c. cookie banner: prima prova "Rifiuta", se non c'è lo nasconde
  const CMP_RIFIUTA = [
    '#onetrust-reject-all-handler', '#CybotCookiebotDialogBodyButtonDecline',
    '.iubenda-cs-reject-btn', '.cky-btn-reject', '.cmplz-deny', '#truste-consent-required',
    '#axeptio_btn_dismiss', '.cm-btn-decline', '#didomi-notice-disagree-button',
    '.qc-cmp2-summary-buttons button[mode="secondary"]', '[data-testid="uc-deny-all-button"]',
    '.fc-cta-do-not-consent', '#cookiescript_reject', '.cc-deny'
  ];
  const CMP_BOX = [
    '#onetrust-banner-sdk', '#onetrust-consent-sdk', '#CybotCookiebotDialog', '#iubenda-cs-banner',
    '.cky-consent-container', '.cmplz-cookiebanner', '#truste-consent-track', '#axeptio_overlay',
    '.klaro', '#didomi-host', '.qc-cmp2-container', '#usercentrics-root', '.fc-consent-root',
    '#cookiescript_injected', '.cc-window', '[id^="sp_message_container_"]', '#cookie-law-info-bar',
    '#BorlabsCookieBox', '.cookie-notice-container', '#cookie-notice'
  ];
  const TESTO_RIFIUTA = /^\s*(rifiuta( tutt[oie])?|rifiuto|nega|non accetto|continua senza accettare|solo (i )?(cookie )?necessari|accetta solo (i )?necessari|reject( all)?|decline( all)?|deny( all)?|only (necessary|essential)|necessary only|refuse|ablehnen|alle ablehnen|tout refuser|rechazar( todo)?)\s*[✕×]?\s*$/i;
  const COOKIE_ZONA = /cookie|consent|gdpr|privacy|cmp/i;

  let sbloccaScroll = false;
  // al massimo 2 click per bottone: alcuni siti lasciano il banner nella pagina anche dopo (YouTube)
  const clicDati = new WeakMap();
  function premi(b) {
    const n = clicDati.get(b) || 0;
    if (n >= 2 || !b.getClientRects().length) return false;
    clicDati.set(b, n + 1);
    b.click();
    return true;
  }
  function cliccaRifiuta(root) {
    for (const sel of CMP_RIFIUTA) {
      const b = root.querySelector(sel);
      if (b && b.offsetParent !== null && premi(b)) return true;
    }
    // generico: un bottone "Rifiuta" dentro una zona che parla di cookie
    for (const b of root.querySelectorAll('button, a[role="button"], [role="button"], input[type="button"]')) {
      const t = (b.innerText || b.value || '').trim();
      if (t.length > 40 || !TESTO_RIFIUTA.test(t)) continue;
      // pagine di solo consenso (consent.youtube.com, consent.google.com...): tutta la pagina è la zona cookie
      let z = b, ok = /^consent\./.test(location.hostname);
      for (let i = 0; i < 8 && z; i++, z = z.parentElement) {
        if (COOKIE_ZONA.test((z.id || '') + ' ' + (typeof z.className === 'string' ? z.className : '') + ' ' + (z.getAttribute('aria-label') || ''))) { ok = true; break; }
      }
      if (ok && premi(b)) return true;
    }
    return false;
  }
  function cookie() {
    if (!attivo('cookie')) return;
    // Usercentrics vive in uno shadow root
    const uc = W.document.querySelector('#usercentrics-root');
    if (uc && uc.shadowRoot && cliccaRifiuta(uc.shadowRoot)) { conta('cookie'); return; }
    if (cliccaRifiuta(W.document)) { conta('cookie'); sbloccaScroll = true; return; }
    for (const sel of CMP_BOX) {
      for (const el of W.document.querySelectorAll(sel)) {
        if (el.style.display !== 'none') {
          el.style.setProperty('display', 'none', 'important');
          sbloccaScroll = true;
          conta('cookie');
        }
      }
    }
  }

  // 3d. newsletter e sondaggi: finestre fisse con un campo email o domande, comparse da sole
  function newsletter() {
    if (!attivo('newsletter')) return;
    const PAROLE = /newsletter|iscriviti|iscrizione|subscribe|sign up|non perderti|sconto del|% di sconto|survey|sondaggio|questionario|how likely|quanto è probabile/i;
    for (const el of W.document.querySelectorAll('div, section, aside, dialog')) {
      const st = W.getComputedStyle(el);
      if (st.position !== 'fixed' || st.display === 'none' || el.dataset.scudoVisto) continue;
      el.dataset.scudoVisto = '1';
      const r = el.getBoundingClientRect();
      if (r.width < 200 || r.height < 120) continue;
      const email = el.querySelector('input[type="email"], input[name*="mail" i]');
      const sondaggio = el.querySelector('input[type="radio"], [class*="survey" i], [id*="survey" i], [class*="qualtrics" i], [id*="hj-survey" i]');
      if ((email || sondaggio) && PAROLE.test(el.innerText || '') && !el.querySelector('input[type="password"]')) {
        el.style.setProperty('display', 'none', 'important');
        sbloccaScroll = true;
        conta('newsletter');
      }
    }
  }

  // 3e. video che ti seguono quando scorri (piccoli, fissi in un angolo)
  function videoFluttuanti() {
    if (!attivo('video')) return;
    for (const v of W.document.querySelectorAll('video, iframe[src*="youtube"], iframe[src*="vimeo"], iframe[src*="dailymotion"], iframe[src*="jwplayer"]')) {
      for (let el = v, i = 0; el && i < 6; el = el.parentElement, i++) {
        const st = W.getComputedStyle(el);
        if (st.position !== 'fixed' && st.position !== 'sticky') continue;
        const r = el.getBoundingClientRect();
        const piccolo = r.width < W.innerWidth * 0.5 && r.height < W.innerHeight * 0.5;
        const angolo = r.bottom > W.innerHeight * 0.6 || r.top < W.innerHeight * 0.15;
        if (piccolo && angolo) {
          el.style.setProperty('display', 'none', 'important');
          conta('video');
        }
        break;
      }
    }
  }

  // ---------- 3f. YouTube: salta le pubblicità nei video ----------
  // Non possiamo bloccare la rete, quindi: quando parte una pubblicità la mettiamo
  // muta, la mandiamo alla fine e premiamo "Salta". Le pubblicità nella pagina le nascondiamo.
  if (/(^|\.)youtube\.com$/.test(location.hostname) && attivo('youtube')) {
    // 1. togli le pubblicità dai dati del video prima che il player le veda
    const CHIAVI_AD = ['adPlacements', 'adSlots', 'playerAds', 'adBreakHeartbeatParams'];
    const giaContati = new Set();
    const togliAd = (o) => {
      if (!o || typeof o !== 'object') return o;
      let tolto = false;
      for (const k of CHIAVI_AD) if (k in o) { delete o[k]; tolto = true; }
      if (o.playerResponse) togliAd(o.playerResponse);
      const id = (o.videoDetails && o.videoDetails.videoId) || location.search;
      if (tolto && !giaContati.has(id)) { giaContati.add(id); conta('youtube'); }
      return o;
    };
    const parseVero = W.JSON.parse;
    W.JSON.parse = function () {
      const r = parseVero.apply(this, arguments);
      try { if (r && typeof r === 'object' && (r.adPlacements || r.playerAds || r.adSlots || r.playerResponse)) togliAd(r); } catch (e) {}
      return r;
    };
    const jsonVero = W.Response.prototype.json;
    W.Response.prototype.json = function () {
      const url = this.url || '';
      return jsonVero.call(this).then((r) => {
        try { if (/\/youtubei\/v1\/(player|next|reel)/.test(url)) togliAd(r); } catch (e) {}
        return r;
      });
    };
    try {
      let iniziale = W.ytInitialPlayerResponse;
      Object.defineProperty(W, 'ytInitialPlayerResponse', {
        configurable: true,
        get: () => iniziale,
        set: (v) => { iniziale = togliAd(v); },
      });
      if (iniziale) togliAd(iniziale);
    } catch (e) {}

    // 2. il messaggio "gli adblock violano i termini": via, e il video riparte
    quandoPronto(() => {
      const css = document.createElement('style');
      css.textContent = 'ytd-enforcement-message-view-model, tp-yt-paper-dialog:has(ytd-enforcement-message-view-model) { display: none !important; }';
      (document.head || document.documentElement).appendChild(css);
    });

    const ytCss = document.createElement('style');
    ytCss.textContent = `
      #masthead-ad, #player-ads, ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer,
      ytd-promoted-sparkles-web-renderer, ytd-promoted-video-renderer, ytd-display-ad-renderer,
      ytd-banner-promo-renderer, ytd-statement-banner-renderer, ytd-companion-slot-renderer,
      ytd-action-companion-ad-renderer, ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-ads"],
      .ytp-ad-overlay-container, .ytp-ad-image-overlay, .ytp-suggested-action-badge,
      ytd-rich-item-renderer:has(ytd-ad-slot-renderer), ytd-reel-video-renderer:has(.ytd-ad-slot-renderer),
      ytm-promoted-sparkles-web-renderer, ad-slot-renderer,
      .ad-showing .ytp-ad-player-overlay-layout, .ad-showing .video-ads
      { display: none !important; }`;
    quandoPronto(() => (document.head || document.documentElement).appendChild(ytCss));

    let inPubblicita = false, eraMuto = false;
    setInterval(() => {
      const player = W.document.querySelector('#movie_player, .html5-video-player');
      const v = player && player.querySelector('video');
      if (!player || !v) return;
      const ad = player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting');
      if (ad) {
        if (!inPubblicita) { inPubblicita = true; eraMuto = v.muted; conta('youtube'); }
        v.muted = true;
        if (isFinite(v.duration) && v.duration > 0) v.currentTime = Math.max(v.duration - 0.1, 0);
        v.playbackRate = 16;
        const salta = player.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-container button');
        if (salta) salta.click();
        // se l'abbiamo mandata alla fine e resta lì (schermata finale), chiudila noi
        if (v.ended || (isFinite(v.duration) && v.currentTime >= v.duration - 0.2)) {
          v.dispatchEvent(new Event('ended'));
          const dlg = W.document.querySelector('ytd-enforcement-message-view-model');
          if (dlg) dlg.remove();
        }
      } else if (inPubblicita) {
        inPubblicita = false;
        v.muted = eraMuto;
        v.playbackRate = 1;
      }
    }, 300);
  }

  // ---------- 3g. modalità concentrazione: su YouTube solo i tuoi argomenti ----------
  // Home, video consigliati e scaffali Shorts: resta solo quello che parla dei tuoi temi.
  // Negli Shorts quelli fuori tema vengono saltati da soli. La ricerca non viene toccata.
  if (/(^|\.)youtube\.com$/.test(location.hostname) && attivo('concentrazione')) {
    // senza accenti e minuscolo, sia i titoli sia le parole (se no «relè» e «realtà virtuale» non combaciano mai)
    const norm = (t) => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const parole = (t) => t.split(',').map(norm).filter(Boolean);
    const temi = parole(get('temi', TEMI_BASE));
    const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // parole corte (git, api...) solo intere, le altre anche come inizio (elettronic -> elettronica)
    const faiRe = (lista) => {
      if (!lista.length) return /(?!)/; // nessuna parola: non prende niente
      const corte = lista.filter((t) => t.length <= 4), lunghe = lista.filter((t) => t.length > 4);
      return new RegExp('(^|[^a-z0-9])(' + [
        ...(lunghe.length ? ['(?:' + lunghe.map(escRe).join('|') + ')'] : []),
        ...(corte.length ? ['(?:' + corte.map(escRe).join('|') + ')(?![a-z0-9])'] : []),
      ].join('|') + ')', 'i');
    };
    const reTemi = faiRe(temi);
    let reEsclusi, canaliNo;
    const rileggi = () => {
      reEsclusi = faiRe(parole(get('esclusi', ESCLUSI_BASE)));
      canaliNo = new Set(get('canaliNo', []).map(norm));
    };
    rileggi();
    // perché un video è nascosto: '' = si vede
    const perche = (testo, canale) => {
      if (canale && canaliNo.has(norm(canale))) return L('canale nascosto', 'hidden channel');
      const x = norm(testo), no = x.match(reEsclusi);
      if (no) return L('parola esclusa', 'excluded word') + ' «' + no[2] + '»';
      return reTemi.test(x) ? '' : L('fuori tema', 'off topic');
    };
    const inTema = (t) => !perche(t);
    const SCHEDE = 'ytd-rich-item-renderer, ytd-compact-video-renderer, yt-lockup-view-model, ytd-reel-item-renderer, ytm-shorts-lockup-view-model, ytd-grid-video-renderer, ytd-compact-radio-renderer, ytd-compact-playlist-renderer';
    quandoPronto(() => {
      const css = document.createElement('style');
      css.textContent = '.ytp-endscreen-content, .ytp-ce-element { display: none !important; } html:not([data-scudo-mostra]) [data-scudo-tema="no"] { display: none !important; } html[data-scudo-mostra] [data-scudo-tema="no"] { opacity: .55; outline: 2px dashed #f59e0b; outline-offset: 2px; } html[data-scudo-mostra] [data-scudo-tema="no"] [data-scudo-tema="no"] { opacity: 1; outline: 0; }';
      (document.head || document.documentElement).appendChild(css);
    });
    // solo dove YouTube sceglie per te: Home, consigliati accanto al video, feed. Ricerca, canali e #hashtag no.
    const paginaFiltrata = () => { const p = location.pathname; return p === '/' || p.startsWith('/watch') || p.startsWith('/feed'); };
    const canaleDi = (el) => {
      const c = el.querySelector('ytd-channel-name a, ytd-channel-name #text') ||
        (/shorts/i.test(el.tagName) || el.querySelector('ytm-shorts-lockup-view-model') ? null : el.querySelector('[class*="MetadataViewModelMetadataRow"], [class*="metadata-view-model__metadata-row"]'));
      return c ? c.textContent.trim() : '';
    };
    // pezzi separati da spazi: con textContent la durata si attacca al titolo («56:25Elettronica») e la prima parola non si riconosce
    const testoDi = (el) => {
      const w = W.document.createTreeWalker(el, 4 /* solo testo */);
      let t = '';
      while (w.nextNode()) t += w.currentNode.data + ' ';
      return t;
    };
    const visti = new WeakMap(); // YouTube ricicla le schede con un altro video dentro: si riguarda se cambia il testo
    function filtra() {
      if (!paginaFiltrata()) { conteggio(0); return; }
      let n = 0;
      for (const el of W.document.querySelectorAll(SCHEDE)) {
        const testo = testoDi(el);
        if (!testo.trim()) continue; // non ancora caricata
        if (visti.get(el) !== testo) {
          visti.set(el, testo);
          const no = perche(testo, canaleDi(el));
          el.dataset.scudoTema = no ? 'no' : 'si';
          el.dataset.scudoPerche = no;
        }
        // una scheda della Home ne contiene un'altra: si conta solo quella fuori
        if (el.dataset.scudoTema === 'no' && !el.parentElement.closest('[data-scudo-tema="no"]')) n++;
      }
      conteggio(n);
    }
    const rifiltra = () => {
      rileggi();
      for (const el of W.document.querySelectorAll(SCHEDE)) visti.delete(el);
      filtra();
    };

    // «23 nascosti · Mostra» in basso a sinistra
    let pillola = null, pillolaVia = false, annulla = null, annullaTimer = 0;
    function conteggio(n) {
      if (!pillola) {
        if (!n || pillolaVia || !document.documentElement) return;
        const g = guscio('position:fixed;left:12px;bottom:12px;z-index:2147483646', `
          .p{display:flex;gap:4px;align-items:center;font:12px system-ui,sans-serif;background:#1d2330;color:#fff;border-radius:99px;padding:4px 6px 4px 12px;box-shadow:0 2px 10px #0005}
          button{font:inherit;border:0;border-radius:99px;padding:4px 9px;cursor:pointer;background:#374151;color:#fff}
          .x{background:transparent;opacity:.7;padding:4px 6px}`);
        const t = h('span', {}), b = h('button', { class: 'm' });
        b.onclick = () => {
          if (annulla) { const f = annulla; annulla = null; clearTimeout(annullaTimer); f(); rifiltra(); return; }
          document.documentElement.toggleAttribute('data-scudo-mostra');
          filtra();
        };
        const x = h('button', { class: 'x', title: L('Chiudi fino al prossimo caricamento', 'Close until the next page load'), 'aria-label': L('Chiudi', 'Close') }, '✕');
        x.onclick = () => { pillolaVia = true; g.host.style.display = 'none'; };
        g.sh.append(h('div', { class: 'p' }, t, b, x));
        document.documentElement.appendChild(g.host);
        pillola = { host: g.host, t, b };
      }
      const metti = (e, v) => { if (e.textContent !== v) e.textContent = v; };
      const mostra = document.documentElement.hasAttribute('data-scudo-mostra');
      pillola.host.style.display = annulla || (n && !pillolaVia) ? '' : 'none';
      metti(pillola.t, annulla ? annulla.testo : n + L(n === 1 ? ' nascosto' : ' nascosti', ' hidden'));
      metti(pillola.b, annulla ? L('Annulla', 'Undo') : mostra ? L('Nascondi', 'Hide') : L('Mostra', 'Show'));
    }
    function cambia(testo, chiave, base, valore) {
      const prima = get(chiave, base);
      set(chiave, valore);
      annulla = () => set(chiave, prima);
      annulla.testo = testo;
      clearTimeout(annullaTimer);
      annullaTimer = setTimeout(() => { annulla = null; filtra(); }, 8000);
      rifiltra();
      if (!pillola) conteggio(1);
    }

    // tasto ✕ sulla scheda sotto il mouse: uno solo per tutta la pagina
    let tasto = null, scheda = null, altezza = 0;
    function chiudiTasto() { if (tasto) { tasto.host.style.display = 'none'; tasto.pan.replaceChildren(); } scheda = null; }
    function creaTasto() {
      const g = guscio('position:fixed;z-index:2147483645', `
        *{box-sizing:border-box} .o{font:13px system-ui,sans-serif}
        button{font:inherit;border:0;border-radius:8px;padding:7px 10px;cursor:pointer;background:#374151;color:#fff;text-align:left}
        .no{background:#1d2330e6;border-radius:99px;padding:0;width:30px;height:30px;text-align:center;font-size:14px;box-shadow:0 1px 6px #0007}
        .no:hover{background:#dc2626}
        .q{margin-top:6px;background:#1d2330;color:#fff;border-radius:12px;padding:10px;width:250px;display:flex;flex-direction:column;gap:7px;box-shadow:0 4px 16px #0007}
        .q button{overflow-wrap:anywhere} .s{opacity:.75;font-size:12px} form{display:flex;gap:6px}
        input{font:inherit;min-width:0;flex:1;border:1px solid #4b5563;border-radius:8px;padding:6px 8px;background:#111827;color:#fff}`);
      const no = h('button', { class: 'no', title: L('Scudo: non mi interessa', 'Scudo: not interested'), 'aria-label': L('Non mi interessa', 'Not interested') }, '✕');
      const pan = h('div', {});
      no.onclick = () => { if (pan.firstChild) chiudiTasto(); else apriScelte(); };
      const o = h('div', { class: 'o' }, no, pan);
      // mentre scrivi, i tasti rapidi di YouTube (k, f, m...) non devono partire
      for (const ev of ['keydown', 'keyup', 'keypress']) o.addEventListener(ev, (e) => { e.stopPropagation(); if (e.key === 'Escape') chiudiTasto(); });
      g.sh.append(o);
      document.documentElement.appendChild(g.host);
      tasto = { host: g.host, pan };
    }
    function apriScelte() {
      const canale = canaleDi(scheda), motivo = scheda.dataset.scudoPerche;
      const righe = [];
      if (motivo) righe.push(h('div', { class: 's' }, L('Nascosto: ', 'Hidden: ') + motivo));
      if (canale && canaliNo.has(norm(canale))) {
        righe.push(h('button', { class: 'can', onclick: () => {
          chiudiTasto();
          cambia(L('Canale riammesso: ', 'Channel restored: ') + canale, 'canaliNo', [], get('canaliNo', []).filter((c) => norm(c) !== norm(canale)));
        } }, L('Riammetti', 'Restore') + ' «' + canale + '»'));
      } else if (canale) {
        righe.push(h('button', { class: 'can', onclick: () => {
          chiudiTasto();
          cambia(L('Nascosto: ', 'Hidden: ') + canale, 'canaliNo', [], [...get('canaliNo', []), canale]);
        } }, L('Nascondi il canale', 'Hide channel') + ' «' + canale + '»'));
      }
      const campo = h('input', { placeholder: L('parola da nascondere', 'word to hide'), 'aria-label': L('Parola da nascondere', 'Word to hide') });
      righe.push(h('form', { onsubmit: (e) => {
        e.preventDefault();
        const nuove = parole(campo.value);
        if (!nuove.length) return;
        chiudiTasto();
        const prima = get('esclusi', ESCLUSI_BASE);
        cambia(L('Nascosto: ', 'Hidden: ') + nuove.join(', '), 'esclusi', ESCLUSI_BASE, [...new Set([...parole(prima), ...nuove])].join(', '));
      } }, campo, h('button', { type: 'submit' }, L('Nascondi', 'Hide'))));
      tasto.pan.replaceChildren(h('div', { class: 'q' }, righe));
    }
    W.document.addEventListener('mouseover', (e) => {
      if (tasto && (e.target === tasto.host || tasto.pan.firstChild)) return;
      const qui2 = paginaFiltrata() && e.target.closest && e.target.closest(SCHEDE);
      if (!qui2) {
        // l'anteprima che parte sopra la miniatura sta fuori dalla scheda: finché il mouse è lì il tasto resta
        const r = scheda && scheda.getBoundingClientRect();
        if (!r || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) chiudiTasto();
        return;
      }
      const el = (qui2.parentElement && qui2.parentElement.closest(SCHEDE)) || qui2;
      if (el === scheda) return;
      if (!tasto) creaTasto();
      scheda = el;
      const r = el.getBoundingClientRect();
      altezza = r.top;
      tasto.host.style.left = Math.max(4, Math.min(r.left + 6, W.innerWidth - 260)) + 'px';
      tasto.host.style.top = Math.max(60, Math.min(r.top + 6, W.innerHeight - 180)) + 'px';
      tasto.host.style.display = '';
    }, true);
    W.addEventListener('scroll', () => { if (scheda && !tasto.pan.firstChild && Math.abs(scheda.getBoundingClientRect().top - altezza) > 4) chiudiTasto(); }, { passive: true });
    W.document.addEventListener('click', (e) => { if (e.isTrusted && tasto && scheda && e.target !== tasto.host) chiudiTasto(); }, true);
    // YouTube manda questo evento anche a fine caricamento: con le scelte aperte si chiude solo se la pagina è cambiata
    let dove = location.href;
    W.document.addEventListener('yt-navigate-finish', () => { if (location.href !== dove) { dove = location.href; chiudiTasto(); } });

    let saltati = 0, ultimoShort = '';
    setInterval(() => {
      if (document.hidden) return;
      filtra();
      const p = location.pathname;
      if (p.startsWith('/shorts/') && p !== ultimoShort) {
        const titolo = W.document.title.replace(/ - YouTube$/, '');
        if (!titolo || titolo === 'YouTube') return; // titolo non ancora aggiornato
        ultimoShort = p;
        if (inTema(titolo)) { saltati = 0; return; }
        if (++saltati > 12) {
          saltati = 0;
          // a turno, gli hashtag dei tuoi argomenti di una parola sola
          const tags = temi.filter((t) => /^[a-z0-9]+$/.test(t));
          if (!tags.length) return;
          const tag = tags[get('turnoTag', 0) % tags.length];
          set('turnoTag', get('turnoTag', 0) + 1);
          avviso('', L('Troppi Shorts fuori tema: ti porto a #', 'Too many off-topic Shorts: taking you to #') + tag);
          location.href = '/hashtag/' + encodeURIComponent(tag) + '/shorts';
          return;
        }
        conta('concentrazione');
        const giu = W.document.querySelector('#navigation-button-down button, button[aria-label*="successivo" i], button[aria-label*="next" i]');
        if (giu) giu.click();
        else W.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, bubbles: true }));
      }
    }, 700);
  }

  // la pagina bloccata (overflow:hidden) dopo aver tolto il banner
  function scroll() {
    if (!sbloccaScroll) return;
    for (const el of [W.document.documentElement, W.document.body]) {
      if (el && W.getComputedStyle(el).overflow === 'hidden') el.style.setProperty('overflow', 'auto', 'important');
    }
    sbloccaScroll = false;
  }

  let giro = 0;
  function fastidi() {
    if (giro) return;
    giro = setTimeout(() => {
      giro = 0;
      try { cookie(); newsletter(); videoFluttuanti(); scroll(); } catch (e) { console.warn('[Scudo]', e); }
    }, 300);
  }
  W.addEventListener('DOMContentLoaded', () => {
    fastidi();
    new MutationObserver(fastidi).observe(W.document.documentElement, { childList: true, subtree: true });
  });
  W.addEventListener('scroll', fastidi, { passive: true });

  // ---------- 4. avviso e pannello ----------
  // Niente innerHTML: YouTube e altri siti (Trusted Types) lo vietano e il pannello non si aprirebbe.
  function h(tag, attr, ...figli) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attr || {})) {
      if (k === 'style') e.style.cssText = v;
      else if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e[k] = v;
      else e.setAttribute(k, v);
    }
    for (const f of figli.flat()) e.append(f instanceof Node ? f : String(f));
    return e;
  }
  function guscio(cssHost, css) {
    const host = h('div', { style: 'all:initial;' + cssHost });
    const sh = host.attachShadow({ mode: 'closed' });
    const st = document.createElement('style');
    st.textContent = css;
    sh.append(st);
    return { host, sh };
  }

  let box = null, timer = 0;
  // «Nascondi 24 ore»: i popup restano bloccati, solo l'avviso sta zitto su questo sito.
  const GIORNO = 24 * 60 * 60 * 1000;
  const zitto = () => (get('avvisoZitto', {})[HOST] || 0) > Date.now();
  function zittisci(ms) {
    const z = get('avvisoZitto', {});
    for (const k of Object.keys(z)) if (z[k] <= Date.now()) delete z[k];   // pulizia delle scadute
    if (ms) z[HOST] = Date.now() + ms; else delete z[HOST];
    set('avvisoZitto', z);
  }
  function avviso(url, testo) {
    if (url) proteggiUscita();
    conta(testo ? 'overlay' : 'popup');
    if (zitto()) return;
    const mostra = () => {
      try {
        if (!box) {
          const g = guscio('position:fixed;right:12px;bottom:12px;z-index:2147483647', `
            .b{font:13px system-ui,sans-serif;background:#1d2330;color:#fff;padding:10px 12px;border-radius:10px;
               box-shadow:0 4px 16px #0006;max-width:320px;display:flex;flex-direction:column;gap:6px;position:relative}
            .u{opacity:.7;word-break:break-all;font-size:11px}
            .r{display:flex;gap:6px;flex-wrap:wrap} button{font:inherit;border:0;border-radius:6px;padding:4px 8px;cursor:pointer}
            .a{background:#3b82f6;color:#fff} .c{background:#374151;color:#fff}
            .x{position:absolute;top:4px;right:4px;background:transparent;color:#fff;opacity:.7;font-size:15px;line-height:1;padding:4px 6px}
            .x:hover{opacity:1} .t{padding-right:22px}`);
          const via = () => { clearTimeout(timer); if (box) { box.host.remove(); box = null; } };
          box = { host: g.host, t: h('div', { class: 't' }), u: h('div', { class: 'u' }), o: h('button', { class: 'a' }, L('Apri', 'Open')),
            s: h('button', { class: 'c' }, L('Consenti su questo sito', 'Allow on this site')),
            z: h('button', { class: 'c', title: L('I popup restano bloccati, non vedi più questo avviso qui per 24 ore', 'Popups stay blocked, this notice is hidden here for 24 hours') }, L('Nascondi 24 ore', 'Hide for 24 hours')),
            x: h('button', { class: 'x', title: L('Chiudi', 'Close'), 'aria-label': L('Chiudi', 'Close') }, '✕') };
          box.s.onclick = () => { set('popupOk', [...new Set([...get('popupOk', []), HOST])]); location.reload(); };
          box.z.onclick = () => { zittisci(GIORNO); via(); };
          box.x.onclick = via;
          g.sh.append(h('div', { class: 'b' }, box.x, box.t, box.u, h('div', { class: 'r' }, box.o, box.z, box.s)));
          document.documentElement.appendChild(g.host);
        }
        box.t.textContent = testo || L('Popup bloccato', 'Popup blocked');
        box.u.textContent = url || '';
        box.o.style.display = url && url !== 'about:blank' ? '' : 'none';
        box.o.onclick = () => { openVero.call(W, url, '_blank', 'noopener'); box.host.remove(); box = null; };
        box.host.style.display = '';
        clearTimeout(timer);
        timer = setTimeout(() => { if (box) box.host.style.display = 'none'; }, 6000);
      } catch (e) { console.warn('[Scudo] avviso:', e); }
    };
    if (document.documentElement) mostra(); else addEventListener('DOMContentLoaded', mostra);
  }

  // pannello delle statistiche: si apre solo dal menu, nessun sito esterno
  function pannelloStats() {
    try {
      salvaStats();
      const st = get('stats', null) || { dal: '-', tot: {}, siti: {}, giorni: {} };
      const nomi = IT ? { popup: 'Popup', overlay: 'Click rubati', pubblicita: 'Pubblicità', cookie: 'Cookie banner', notifiche: 'Notifiche',
        newsletter: 'Newsletter e sondaggi', video: 'Video che ti seguono', autoplay: 'Autoplay', youtube: 'Pubblicità di YouTube', tracker: 'Tracker fermati', link: 'Link puliti', concentrazione: 'Shorts fuori tema' }
        : { popup: 'Popups', overlay: 'Stolen clicks', pubblicita: 'Ads', cookie: 'Cookie banners', notifiche: 'Notifications',
          newsletter: 'Newsletters, surveys', video: 'Floating videos', autoplay: 'Autoplay', youtube: 'YouTube ads', tracker: 'Trackers stopped', link: 'Cleaned links', concentrazione: 'Off-topic Shorts' };
      const tot = Object.values(st.tot).reduce((a, b) => a + b, 0);
      const max = Math.max(1, ...Object.values(st.tot));
      const maxG = Math.max(1, ...Object.values(st.giorni));
      const g = guscio('position:fixed;inset:0;z-index:2147483647', `
        .f{position:fixed;inset:0;background:#0007;display:flex;align-items:center;justify-content:center;font:14px system-ui,sans-serif}
        .p{background:#1d2330;color:#fff;border-radius:14px;padding:18px;width:min(380px,calc(100vw - 32px));max-height:90vh;overflow:auto}
        h2{margin:0 0 2px;font-size:18px} .s{opacity:.7;font-size:12px;margin-bottom:12px} .n{font-size:32px;font-weight:700}
        .r{display:grid;grid-template-columns:150px 1fr 40px;gap:8px;align-items:center;margin:5px 0;font-size:13px}
        .r i{display:block;height:8px;border-radius:4px;background:#3b82f6;min-width:2px} .r b{text-align:right}
        .g{display:flex;align-items:flex-end;gap:3px;height:50px;margin:8px 0 12px} .g i{flex:1;background:#22c55e;border-radius:3px 3px 0 0;min-height:2px}
        ul{margin:6px 0 14px;padding-left:18px} li b{opacity:.7;margin-left:4px}
        .k{display:flex;gap:8px} button{font:inherit;border:0;border-radius:8px;padding:6px 10px;cursor:pointer;background:#374151;color:#fff}
        .c{background:#3b82f6}`);
      const chiudi = () => g.host.remove();
      const siti = Object.entries(st.siti).slice(0, 5);
      const fondo = h('div', { class: 'f', onclick: (e) => { if (e.target === fondo) chiudi(); } },
        h('div', { class: 'p' },
          h('h2', {}, L('Le mie statistiche', 'My statistics')),
          h('div', { class: 's' }, L(`Dal ${st.dal} · restano solo su questo browser`, `Since ${st.dal} · kept only in this browser`)),
          h('div', { class: 'n' }, tot), h('div', { class: 's' }, L('fastidi bloccati', 'annoyances blocked')),
          Object.keys(nomi).map((k) => h('div', { class: 'r' }, h('span', {}, nomi[k]),
            h('i', { style: `width:${((st.tot[k] || 0) / max) * 100}%` }), h('b', {}, st.tot[k] || 0))),
          h('div', { class: 's', style: 'margin:12px 0 0' }, L('Ultimi 14 giorni', 'Last 14 days')),
          h('div', { class: 'g' }, Object.entries(st.giorni).map(([d, n]) => h('i', { title: `${d}: ${n}`, style: `height:${(n / maxG) * 100}%` }))),
          h('div', { class: 's', style: 'margin:0' }, L('Siti più fastidiosi', 'Most annoying sites')),
          h('ul', {}, siti.length ? siti.map(([s2, n]) => h('li', {}, s2 + ' ', h('b', {}, n))) : h('li', {}, L('ancora niente', 'nothing yet'))),
          h('div', { class: 'k' },
            h('button', { class: 'c', onclick: chiudi }, L('Chiudi', 'Close')),
            h('button', { onclick: () => { if (confirm(L('Azzerare le statistiche?', 'Reset the statistics?'))) { set('stats', null); chiudi(); } } }, L('Azzera', 'Reset')))));
      g.sh.append(fondo);
      document.documentElement.appendChild(g.host);
    } catch (e) { alert(L('Scudo: il pannello non si apre su questa pagina (', 'Scudo: the panel cannot open on this page (') + e.message + ')'); }
  }


  menu();

  function menu() {
    try {
      const FILTRI = get('filtriUrl', '');
      const inPausa = get('pausa', []).includes(HOST);
      GM_registerMenuCommand(inPausa ? L(`▶️ Riaccendi su ${HOST}`, `▶️ Turn on for ${HOST}`) : L(`⏸️ Spegni su ${HOST}`, `⏸️ Turn off for ${HOST}`), () => {
        const l = get('pausa', []);
        set('pausa', inPausa ? l.filter((h) => h !== HOST) : [...l, HOST]);
        location.reload();
      });
      if (zitto()) GM_registerMenuCommand(L(`🔔 Mostra di nuovo gli avvisi su ${HOST}`, `🔔 Show notices again on ${HOST}`), () => { zittisci(0); location.reload(); });
      const ok = get('popupOk', []).includes(HOST);
      GM_registerMenuCommand(ok ? L(`🚫 Blocca di nuovo i popup su ${HOST}`, `🚫 Block popups again on ${HOST}`) : L(`✅ Consenti popup su ${HOST}`, `✅ Allow popups on ${HOST}`), () => {
        const l = get('popupOk', []);
        set('popupOk', ok ? l.filter((h) => h !== HOST) : [...l, HOST]);
        location.reload();
      });
      const nomi = IT ? { cookie: 'Cookie banner', notifiche: 'Richieste di notifiche', newsletter: 'Newsletter e sondaggi', video: 'Video che ti seguono', autoplay: 'Video che partono da soli', youtube: 'Pubblicità di YouTube', tracker: 'Tracker', link: 'Link puliti', concentrazione: 'Modalità concentrazione (YouTube)' }
        : { cookie: 'Cookie banners', notifiche: 'Notification requests', newsletter: 'Newsletters and surveys', video: 'Floating videos', autoplay: 'Autoplaying videos', youtube: 'YouTube ads', tracker: 'Trackers', link: 'Clean links', concentrazione: 'Focus mode (YouTube)' };
      const f = Object.assign({ cookie: true, notifiche: true, newsletter: true, video: true, autoplay: true, youtube: true, tracker: true, link: true, concentrazione: false }, get('fastidi', {}));
      for (const k of Object.keys(nomi)) {
        GM_registerMenuCommand(`${f[k] !== false ? '🟢' : '⚪'} ${nomi[k]} ${L('(ovunque)', '(everywhere)')}`, () => {
          f[k] = f[k] === false; set('fastidi', f); location.reload();
        });
      }
      const on = get('statsOn', false);
      if (on) GM_registerMenuCommand(L('📊 Le mie statistiche', '📊 My statistics'), pannelloStats);
      GM_registerMenuCommand(on ? L('📊 Spegni statistiche', '📊 Turn statistics off') : L('📊 Attiva statistiche personali', '📊 Turn on personal statistics'), () => {
        set('statsOn', !on); location.reload();
      });
      if (/(^|\.)youtube\.com$/.test(location.hostname)) {
        GM_registerMenuCommand(L('🎯 Argomenti della concentrazione', '🎯 Focus mode topics'), () => {
          const t = prompt(L('Argomenti, separati da virgole (bastano gli inizi: «elettronic» prende elettronica ed elettronico)', 'Topics, separated by commas (beginnings are enough: «electronic» also matches electronics)'), get('temi', TEMI_BASE));
          if (t !== null) { set('temi', t.trim() || TEMI_BASE); location.reload(); }
        });
        GM_registerMenuCommand(L('🚫 Parole escluse dalla concentrazione', '🚫 Words excluded in focus mode'), () => {
          const t = prompt(L('Parole escluse, separate da virgole: un video che ne contiene una resta nascosto anche se è in tema. Vuoto = nessuna.', 'Excluded words, separated by commas: a video containing one stays hidden even if it is on topic. Empty = none.'), get('esclusi', ESCLUSI_BASE));
          if (t !== null) { set('esclusi', t.trim()); location.reload(); }
        });
        GM_registerMenuCommand(L('🚫 Canali nascosti', '🚫 Hidden channels'), () => {
          const t = prompt(L('Canali nascosti, separati da | . Vuoto = nessuno.', 'Hidden channels, separated by | . Empty = none.'), get('canaliNo', []).join(' | '));
          if (t !== null) { set('canaliNo', t.split('|').map((c) => c.trim()).filter(Boolean)); location.reload(); }
        });
      }
      GM_registerMenuCommand(L('🔍 Diagnosi', '🔍 Diagnostics'), () => {
        const v = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '?';
        const yt = /(^|\.)youtube\.com$/.test(location.hostname);
        const mondo = !yt ? L('si controlla solo su YouTube', 'can only be checked on YouTube')
          : typeof W.ytcfg !== 'undefined' || typeof W.yt !== 'undefined' ? L('pagina (ok)', 'page (ok)')
          : L('separato: i blocchi su player e tracker non arrivano alla pagina', 'isolated: player and tracker blocking cannot reach the page');
        alert([
          'Scudo ' + v + (typeof GM_info !== 'undefined' && GM_info.sandboxMode ? ' · sandbox ' + GM_info.sandboxMode : ''),
          L('mondo dello script: ', 'script world: ') + mondo,
          L('filtri: ', 'filters: ') + (!FILTRI ? L('non impostati', 'not set') : get('fVer', '') || L('non ancora scaricati', 'not downloaded yet')),
          L('su questa pagina: ', 'on this page: ') + (Object.entries(qui).map(([k, n]) => k + ' ' + n).join(', ') || L('niente bloccato finora', 'nothing blocked so far')),
        ].join('\n'));
      });
      GM_registerMenuCommand((FILTRI ? '🟢 ' : '⚪ ') + L('Filtri dal tuo Pi-hole', 'Filters from your Pi-hole'), () => {
        const t = prompt(L('Indirizzo dei filtri, per esempio http://pi.hole/scudo . Vuoto = spenti.', 'Filter address, for example http://pi.hole/scudo . Empty = off.'), FILTRI || 'http://pi.hole/scudo');
        if (t === null) return;
        const nuovo = t.trim().replace(/\/+$/, '');
        if (nuovo && !/^https?:\/\/[^\s/]+/i.test(nuovo)) { alert(L('Indirizzo non valido: deve iniziare con http:// o https://', 'Invalid address: it must start with http:// or https://')); return; }
        set('filtriUrl', nuovo);
        set('fBase', null); set('fVer', ''); set('fSiti', {}); set('fControllo', 0); // si riparte dai filtri nuovi
        location.reload();
      });
    } catch (e) {}
  }
})();
