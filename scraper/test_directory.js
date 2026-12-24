#!/usr/bin/env node
/* Ranger Hawk - the Directory (docs/directory.js, docs/data/ut/directory.json), offline.

   Two halves. The first reads the hand-kept listings file the way a reviewer would: every
   listing has a name, a known category, an https link of its own and a source, and nothing in
   the file looks like a phone number, an email address or a street address (CLAUDE.md,
   Content rules). The second loads every script index.html loads into a VM with a stub DOM
   and draws the screen. Nothing touches the network. Run:  node scraper/test_directory.js */
'use strict';
process.env.TZ = 'America/Denver';
const fs = require('fs'), path = require('path'), vm = require('vm');

const ROOT = path.resolve(__dirname, '..'), DOCS = path.join(ROOT, 'docs');
const INDEX = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const NOW = Date.parse('2026-12-20T18:00:00Z');
const DATA_FILE = path.join(DOCS, 'data', 'ut', 'directory.json');

let pass = 0, fail = 0, finished = false;
function ok(name, cond, detail) {
  if (cond) { pass++; return; }
  fail++; console.log('  FAIL ' + name + (detail ? '\n       got ' + String(detail).slice(0, 500) : ''));
}
const tick = () => new Promise(resolve => setImmediate(resolve));
process.on('beforeExit', () => { if (!finished) { console.log('  ERROR test_directory ended before its last check: an await never settled (' + pass + ' passed so far)'); process.exit(1); } });

/* ----------------------------------------------------------------- harness --- */
async function app(opts = {}) {
  const store = new Map(Object.entries(opts.storage || {})), fetched = [], pending = [], pixels = [], listeners = {};
  let currentTime = opts.now || NOW;
  const element = id => { let html = ''; return { id, hidden: id === 'sheet', style: {}, dataset: {}, textContent: '', scrollTop: 0, classList: { toggle() {}, add() {}, remove() {} },
    setAttribute() {}, addEventListener() {}, focus() {}, setSelectionRange() {}, querySelectorAll() { return []; },
    get innerHTML() { return html; }, set innerHTML(v) { html = String(v); } }; };
  const elements = Object.fromEntries(['view', 'tabs', 'title', 'homesel', 'offline', 'sheet', 'sheetin'].map(id => [id, element(id)]));
  class TestDate extends Date { constructor(...a) { super(...(a.length ? a : [currentTime])); } static now() { return currentTime; } }
  const box = {
    console, Date: TestDate, Math, JSON, Object, Array, String, Number, RegExp, Promise, Set, Map, Intl, Error, isFinite, parseInt, parseFloat,
    URL, URLSearchParams, encodeURIComponent, decodeURIComponent, location: { href: 'https://rangerhawk.com/', search: '', reload() {} },
    setTimeout() { return 0; }, clearTimeout() {}, setInterval() { return 0; }, clearInterval() {},
    document: { referrer: '', body: { classList: { toggle() {} } }, getElementById(id) { return elements[id] || null; },
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); }, querySelectorAll() { return []; }, createElement() { return element('created'); }, head: { appendChild() {} } },
    window: { scrollTo() {}, addEventListener() {} },
    navigator: { onLine: false, geolocation: { getCurrentPosition() {} } },
    localStorage: { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    fetch(url) { fetched.push(String(url)); return new Promise((resolve, reject) => pending.push({ url: String(url), resolve, reject })); },
    Image: class { set src(v) { pixels.push(String(v)); } }
  };
  vm.createContext(box);
  const scripts = [...INDEX.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)].map(m => m[1]);
  for (const file of scripts) {
    let code = fs.readFileSync(path.join(DOCS, file), 'utf8');
    if (file === 'site.js' && opts.counter !== undefined) code = code.replace(/const COUNTER_CODE = '[^']*';/, 'const COUNTER_CODE = ' + JSON.stringify(opts.counter) + ';');
    if (file === 'stories.js' && opts.email) code = code.replace("const STORY_EMAIL = 'pete@rangerhawk.com';", `const STORY_EMAIL = ${JSON.stringify(opts.email)};`);
    new vm.Script(code, { filename: file, importModuleDynamically: () => Promise.reject(new Error('no dynamic import in the test')) }).runInContext(box);
  }
  const fixtures = { 'directory.json': opts.directory };
  async function flush() {
    for (let turn = 0, idle = 0; turn < 80 && idle < 3; turn++) {
      const batch = pending.splice(0); idle = batch.length ? 0 : idle + 1;
      for (const request of batch) {
        const name = request.url.split('/').pop();
        if (Object.prototype.hasOwnProperty.call(fixtures, name) && fixtures[name] !== undefined) {
          const body = fixtures[name];
          if (body === null) request.resolve({ ok: false, status: 404, json: async () => null });
          else request.resolve({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(body)) });
          continue;
        }
        const file = path.resolve(DOCS, request.url.replace(/^\.\//, ''));
        if (!file.startsWith(DOCS + path.sep) || !fs.existsSync(file)) { request.resolve({ ok: false, status: 404, json: async () => null }); continue; }
        try { const value = JSON.parse(fs.readFileSync(file, 'utf8')); request.resolve({ ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(value)) }); }
        catch (e) { request.reject(e); }
      }
      await tick();
    }
    if (pending.length) throw new Error('fetches did not settle: ' + pending.map(p => p.url).join(', '));
  }
  async function click(dataset) {
    const target = { dataset, closest(selector) { return Object.keys(dataset).some(k => selector.includes('[data-' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + ']')) ? this : null; } };
    for (const fn of listeners.click || []) fn({ target, preventDefault() {}, stopPropagation() {} });
    await flush();
  }
  await flush();
  const run = code => vm.runInContext(code, box);
  const go = async t => { run(`tab = ${JSON.stringify(t)}; render();`); await flush(); return elements.view.innerHTML; };
  return { box, store, fetched, pixels, elements, flush, click, run, go, scripts, setTime: t => { currentTime = t; }, view: () => elements.view.innerHTML };
}
const strip = h => h.replace(/<[^>]+>/g, ' ').replace(/&middot;/g, '·').replace(/&rsaquo;/g, '›').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
const SMALL = { _note: 'fixture', checked: '2026-12-15',
  categories: [{ id: 'outfitter', title: 'Hunting outfitters and guides', sub: 'Guided hunts in Utah.', notes: [{ text: 'An agency sentence.', url: 'https://example.gov/rule', label: 'The rule' }] },
    { id: 'processor', title: 'Game processors', sub: 'Wild game processing for hunters.' },
    { id: 'empty', title: 'Empty category' }],
  items: [
    { id: 'zeta-outfitters', name: 'Zeta Outfitters', category: 'outfitter', town: 'Kamas', county: 'Summit', tags: ['elk', 'mule deer'], url: 'https://zeta.example/', source: 'https://zeta.example/', checked: '2026-12-15' },
    { id: 'alpha-guides', name: 'Alpha Guides', category: 'outfitter', town: 'Vernal', county: 'Uintah', tags: ['pronghorn'], url: 'https://alpha.example/', source: 'https://alpha.example/', checked: '2026-12-15' },
    { id: 'bravo-meats', name: 'Bravo Meats', category: 'processor', town: 'Price', county: 'Carbon', tags: ['deer', 'jerky'], url: 'https://bravo.example/', source: 'https://bravo.example/', checked: '2026-12-15' },
    { id: 'bad-link', name: 'Plain Link', category: 'processor', town: 'Nephi', county: 'Juab', tags: [], url: 'http://plain.example/', source: 'http://plain.example/' },
    { id: 'Bad Id', name: 'Bad Id', category: 'processor', town: 'Nephi', county: 'Juab', tags: [], url: 'https://badid.example/', source: 'https://badid.example/' },
    { id: 'stray', name: 'Stray', category: 'nope', town: 'Moab', county: 'Grand', tags: [], url: 'https://stray.example/', source: 'https://stray.example/' }] };

(async () => {
  /* ------------------------------------------------ 1. the listings file itself --- */
  let D = null;
  try { D = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { ok('directory.json parses', false, e.message); }
  if (D) {
    const cats = new Set((D.categories || []).map(c => c.id));
    ok('directory.json has categories and items', Array.isArray(D.categories) && D.categories.length >= 5 && Array.isArray(D.items) && D.items.length >= 50, `${(D.categories || []).length} categories, ${(D.items || []).length} items`);
    ok('checked is a date', /^\d{4}-\d{2}-\d{2}$/.test(D.checked || ''), D.checked);
    const ids = D.items.map(x => x.id);
    ok('every id is a unique slug', ids.every(i => /^[a-z0-9-]+$/.test(i)) && new Set(ids).size === ids.length, ids.filter((i, n) => ids.indexOf(i) !== n || !/^[a-z0-9-]+$/.test(i)).join(', '));
    const bad = D.items.filter(x => !x.name || !cats.has(x.category) || !/^https:\/\//.test(x.url || '') || !/^https?:\/\//.test(x.source || '') || !/^\d{4}-\d{2}-\d{2}$/.test(x.checked || '') || !(x.town || x.county));
    ok('every listing has a name, a known category, an https link, a source, a checked date and a town or county', !bad.length, bad.map(x => x.id).join(', '));
    ok('no listing carries its evidence quote (that stays in research)', D.items.every(x => !('evidence' in x)));
    ok('no county is written with the word County (the screen adds it)', D.items.every(x => !/county$/i.test(x.county || '')), D.items.filter(x => /county$/i.test(x.county || '')).map(x => x.id).join(', '));
    const text = JSON.stringify(D.items);
    const PHONE = /\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/, EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/, STREET = /\b\d{2,6}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9 ]{0,30}\b(?:St|Street|Ave|Avenue|Rd|Road|Hwy|Highway|Dr|Drive|Ln|Lane|Blvd|Way)\b/i;
    ok('no phone number in the listings', !PHONE.test(text), (text.match(PHONE) || [])[0]);
    ok('no email address in the listings', !EMAIL.test(text), (text.match(EMAIL) || [])[0]);
    ok('no street address in the listings', !STREET.test(JSON.stringify(D.items.map(x => [x.name, x.town, x.county, x.tags]))), '');
    const words = JSON.stringify([D.items.map(x => [x.name, x.town, x.county, x.tags]), D.categories.map(c => [c.title, c.sub, (c.notes || []).map(n => n.text)])]);
    ok('no ten-digit number and no Utah grid address (466 W 400 N) in any name, town, tag or note', !/\b\d{10}\b/.test(words) && !/\b\d{1,5}\s+[NSEW]\.?\s+\d{1,5}\s+[NSEW]\b/.test(words), (words.match(/\b\d{10}\b|\b\d{1,5}\s+[NSEW]\.?\s+\d{1,5}\s+[NSEW]\b/) || [])[0]);
    ok('no phone number or email in the category notes', !PHONE.test(words) && !EMAIL.test(words));
    ok('a county is shown only beside a town', D.items.every(x => !x.county || x.town), D.items.filter(x => x.county && !x.town).map(x => x.id).join(', '));
    ok('no aggregator or short-term-rental link', D.items.every(x => !/airbnb|vrbo|hipcamp|yelp|facebook\.com|tripadvisor|yellowpages/i.test(x.url)), D.items.filter(x => /airbnb|vrbo|hipcamp|yelp|facebook\.com|tripadvisor|yellowpages/i.test(x.url)).map(x => x.id).join(', '));
    ok('every category with listings has a title and a line under it', D.categories.filter(c => D.items.some(x => x.category === c.id)).every(c => c.title && c.sub));
    ok('every note links to an https page', D.categories.every(c => (c.notes || []).every(n => n.text && /^https:\/\//.test(n.url || ''))));
  }

  /* ---------------------------------------------- 2. wiring: sw.js, index, Menu --- */
  const sw = fs.readFileSync(path.join(DOCS, 'sw.js'), 'utf8');
  ok('sw.js is v61 and lists directory.js and directory.json once each', /VERSION = 'ranger-hawk-v61'/.test(sw) && ["'./directory.js'", "'./data/ut/directory.json'"].every(f => sw.split(f).length - 1 === 1));
  const scripts = [...INDEX.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)].map(m => m[1]);
  ok('index.html loads directory.js once, after stories.js (it reads STORY_EMAIL)', scripts.filter(s => s === 'directory.js').length === 1 && scripts.indexOf('directory.js') > scripts.indexOf('stories.js'), scripts.join(' '));
  const src = fs.readFileSync(path.join(DOCS, 'directory.js'), 'utf8');
  ok('no emoji in the screen', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(src));
  ok('the screen writes no address of its own (the email is STORY_EMAIL from stories.js)', !/@[a-z0-9-]+\.[a-z]/i.test(src.replace(/\/\*[\s\S]*?\*\//g, '')));

  /* ------------------------------------------------------------ 3. the screen --- */
  {
    const A = await app({ directory: SMALL });
    let h = await A.go('directory'), t = strip(h);
    ok('the title is Outdoor directory', A.elements.title.textContent === 'Outdoor directory', A.elements.title.textContent);
    ok('the intro says free, not paid, not an endorsement, and to check with them', /Businesses and public agencies that serve hunters and anglers in Utah\. Every listing is free: none is paid, and a listing is not an endorsement\./.test(t) && /check licences, prices and dates with them/.test(t), t.slice(0, 400));
    ok('the checked date reads in words', /Listings checked on or after 15 December 2026\./.test(t), t.slice(0, 400));
    ok('three valid listings are drawn; http, a bad id and an unknown category are not', (h.match(/class="row"/g) || []).length === 3 && h.indexOf('plain.example') < 0 && h.indexOf('badid.example') < 0 && h.indexOf('stray.example') < 0, (h.match(/class="row"/g) || []).length);
    ok('listings are A-Z within a category', h.indexOf('Alpha Guides') < h.indexOf('Zeta Outfitters'));
    ok('a listing shows town, county and tags', /Kamas, Summit County · elk, mule deer/.test(t), t);
    ok('a listing opens its own site in a new tab and carries its id', /<a class="row" href="https:\/\/zeta\.example\/" target="_blank" rel="noopener" data-dirout="zeta-outfitters"/.test(h));
    ok('the category note shows its own link', /An agency sentence\. <a href="https:\/\/example\.gov\/rule" target="_blank" rel="noopener">The rule<\/a>/.test(h));
    ok('a category with no listings and no notes has no chip and no section', h.indexOf('Empty category') < 0);
    ok('chips: All and the two categories', (h.match(/data-dircat=/g) || []).length === 3 && /data-dircat="all" aria-pressed="true"/.test(h));
    ok('the get-listed line mails pete@rangerhawk.com with a subject', /href="mailto:pete@rangerhawk\.com\?subject=Ranger%20Hawk%20directory"/.test(h) && /to be listed free, or to correct or remove a listing\./.test(t));
    ok('the not-affiliated and not-legal-advice line is there', /not affiliated with the Utah Division of Wildlife Resources or any business listed here\. Nothing here is legal advice\./.test(t));
    await A.click({ dircat: 'processor' }); h = A.view();
    ok('the Game processors chip shows only processors', h.indexOf('Bravo Meats') > 0 && h.indexOf('Zeta Outfitters') < 0 && /data-dircat="processor" aria-pressed="true"/.test(h));
    await A.click({ dircat: 'all' });
    A.run('query = "vernal"; render();'); h = A.view();
    ok('search finds by town', h.indexOf('Alpha Guides') > 0 && h.indexOf('Zeta Outfitters') < 0 && h.indexOf('Bravo Meats') < 0);
    A.run('query = "jerky"; render();'); h = A.view();
    ok('search finds by tag and hides categories with no match', h.indexOf('Bravo Meats') > 0 && h.indexOf('id="dir-outfitter"') < 0);
    A.run('query = "nothing like this"; render();'); h = A.view();
    ok('a search with no match says so', /Nothing listed matches/.test(h));
  }
  {
    const F = await app({ directory: null });
    const h = await F.go('directory');
    ok('a failed load says so and still shows how to get listed', /The directory did not load\. It needs a signal the first time\./.test(h) && /mailto:pete@rangerhawk\.com/.test(h));
  }
  {
    const E = await app({ directory: SMALL, counter: 'abc' });
    await E.go('directory');
    E.box.navigator.onLine = true;
    const before = E.pixels.length;
    await E.click({ dirout: 'zeta-outfitters' });
    const sent = E.pixels.slice(before).map(u => new URL(u));
    ok('a tap on a listing sends one event, /event/dir-<id>, with nothing else', sent.length === 1 && sent[0].searchParams.get('p') === '/event/dir-zeta-outfitters' && sent[0].searchParams.get('e') === 'true', sent.map(String).join(' '));
    const off = await app({ directory: SMALL, counter: '' });
    await off.go('directory'); off.box.navigator.onLine = true;
    const b2 = off.pixels.length; await off.click({ dirout: 'zeta-outfitters' });
    ok('with the counter off, a tap sends nothing', off.pixels.length === b2);
  }
  {
    const R = await app({});
    const h = await R.go('directory');
    const n = D ? D.items.length : -1;
    ok('the real file draws every listing', (h.match(/class="row"/g) || []).length === n, `${(h.match(/class="row"/g) || []).length} of ${n}`);
    ok('the Menu lists the Outdoor directory', R.run("GO_DEST.some(d => d.id === 'directory' && d.tab === 'directory')"));
  }

  /* ------------------------------------------------------- 4. the static page --- */
  const page = path.join(DOCS, 'directory', 'index.html');
  if (fs.existsSync(page) && D) {
    const p = fs.readFileSync(page, 'utf8');
    ok('the static page links every listing', D.items.every(x => p.indexOf('href="' + x.url.replace(/&/g, '&amp;') + '"') >= 0), D.items.filter(x => p.indexOf('href="' + x.url.replace(/&/g, '&amp;') + '"') < 0).map(x => x.id).join(', '));
    ok('the static page has no chips and no search box', p.indexOf('data-dircat') < 0 && p.indexOf('id="q"') < 0);
    ok('the static page is in the sitemap', fs.readFileSync(path.join(DOCS, 'sitemap.xml'), 'utf8').indexOf('<loc>https://rangerhawk.com/directory/</loc>') >= 0);
  } else ok('docs/directory/index.html exists (run node scraper/build_pages.js --date=YYYY-MM-DD)', false);

  finished = true;
  console.log(`test_directory: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { finished = true; console.log('  ERROR ' + (e && e.stack || e)); process.exit(1); });
