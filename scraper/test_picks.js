#!/usr/bin/env node
/* Ranger Hawk - Picks and Stories (docs/picks.js, docs/stories.js), offline.

   Loads every script index.html loads into a VM with a stub DOM, a stub localStorage and a
   fetch that answers from docs/ or from the fixtures built here. Nothing touches the
   network. Run:  node scraper/test_picks.js

   The settle rules themselves (noon Utah time two days after, never overwrite, a missing
   value, which band) are tested in scraper/test_picks.py; this file tests what the phone
   shows and what it does with a tap. Section 3 runs again under other phone clocks, named
   in PK_TEST_ZONE, because the lock is Utah's midnight whatever the phone says. */
'use strict';
process.env.TZ = process.env.PK_TEST_ZONE || 'America/Denver';
const fs = require('fs'), path = require('path'), vm = require('vm'), { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..'), DOCS = path.join(ROOT, 'docs');
const INDEX = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const NOW = Date.parse('2026-12-20T18:00:00Z');   // 11:00 am MST, Sunday 20 December 2026

let pass = 0, fail = 0, finished = false;
function ok(name, cond, detail) {
  if (cond) { pass++; return; }
  fail++; console.log('  FAIL ' + name + (detail ? '\n       got ' + String(detail).slice(0, 500) : ''));
}
const tick = () => new Promise(resolve => setImmediate(resolve));
process.on('beforeExit', () => { if (!finished) { console.log('  ERROR test_picks ended before its last check: an await never settled (' + pass + ' passed so far)'); process.exit(1); } });

/* ---------------------------------------------------------------- fixtures --- */
const BANDS3 = (a, b, unit = 'in') => [
  { id: 'low', label: `Under ${a} ${unit}`, lo: null, hi: a },
  { id: 'mid', label: `${a} to ${b - 1} ${unit}`, lo: a, hi: b },
  { id: 'high', label: `${b} ${unit} or more`, lo: b, hi: null }];
const SNOW_Q = (id, date) => ({ id, kind: 'snow', site: '828:UT:SNTL', place: 'Trial Lake', date, unit: 'in', bands: BANDS3(30, 40),
  source: 'USDA NRCS SNOTEL', source_url: 'https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=828' });
const QUESTIONS = { _note: 'fixture', questions: [
  SNOW_Q('s-settled-right', '2026-12-15'),
  SNOW_Q('s-settled-wrong', '2026-12-16'),
  SNOW_Q('s-settled-none', '2026-12-17'),
  SNOW_Q('s-closed', '2026-12-20'),
  SNOW_Q('s-open', '2026-12-21'),
  { id: 'l-open', kind: 'lake', site: '10010000', place: 'Great Salt Lake south arm', date: '2027-03-01', unit: 'ft',
    bands: [{ id: 'low', label: 'Below 4,191.1 ft', lo: null, hi: 4191.1 }, { id: 'mid', label: '4,191.1 to 4,191.5 ft', lo: 4191.1, hi: 4191.6 }, { id: 'high', label: '4,191.6 ft or higher', lo: 4191.6, hi: null }],
    source: 'USGS Water Services', source_url: 'https://waterdata.usgs.gov/monitoring-location/10010000/' }] };
const RESULT = (value, date) => ({ value, unit: 'in', date, read_at: date + 'T20:00:00Z', flag: 'qc V; qa R', source_url: 'https://wcc.sc.egov.usda.gov/nwcc/site?sitenum=828' });
const RESULTS = { 's-settled-right': RESULT(35, '2026-12-15'), 's-settled-wrong': RESULT(41, '2026-12-16'), 's-settled-none': RESULT(12, '2026-12-17') };
const SNOW = { stations: [{ station: '828:UT:SNTL', name: 'Trial Lake', where: 'Uintas, Mirror Lake Hwy', elev_ft: 9970, depth_in: 24, date: '2026-12-14' }], source: 'USDA NRCS SNOTEL (AWDB REST API)' };
const LAKE = { sites: [{ site: '10010000', name: 'Great Salt Lake, south arm (Saltair)', elev_ft: 4190.5, at: '2026-12-15T10:45:00.000-07:00', change_30d_ft: 0.4 }], reference: {} };
const STORY = (id, date, extra = {}) => Object.assign({ id, first_name: 'Sam', title: 'Title ' + id, date, body: ['First paragraph of ' + id + '.', 'Second paragraph of ' + id + '.'], featured: false }, extra);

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
  const fixtures = { 'picks_questions.json': opts.questions, 'picks_results.json': opts.results, 'stories.json': opts.stories, 'snow.json': opts.snow, 'lake_level.json': opts.lake };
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
const FULL = { questions: QUESTIONS, results: RESULTS, snow: SNOW, lake: LAKE, stories: { items: [] } };
const strip = h => h.replace(/<[^>]+>/g, ' ').replace(/&middot;/g, '·').replace(/&hellip;/g, '…').replace(/&amp;/g, '&').replace(/\s+/g, ' ');

/* ---------------------------------------------- band labels agree with lo/hi --- */
/* A label is "Under 34 in" / "34 to 42 in" / "43 in or more", or "Below 4,191.1 ft" /
   "4,191.1 to 4,191.5 ft" / "4,191.6 ft or higher". The step is one whole unit for snow and
   0.1 for the lake; the middle band's hi is the next cut point, so its label ends one step below. */
function labelAgrees(q) {
  const n = s => Number(String(s).replace(/,/g, ''));
  const step = q.unit === 'in' ? 1 : 0.1, eq = (a, b) => Math.abs(a - b) < 1e-9, u = q.unit;
  const [a, b, c] = q.bands;
  const re = { low: q.unit === 'in' ? /^Under ([\d,.]+) in$/ : /^Below ([\d,.]+) ft$/, mid: new RegExp('^([\\d,.]+) to ([\\d,.]+) ' + u + '$'),
    high: q.unit === 'in' ? /^([\d,.]+) in or more$/ : /^([\d,.]+) ft or higher$/ };
  const la = re.low.exec(a.label), lb = re.mid.exec(b.label), lc = re.high.exec(c.label);
  return !!(la && lb && lc) && a.lo === null && c.hi === null && eq(n(la[1]), a.hi) && eq(n(lb[1]), b.lo) && eq(n(lb[2]), b.hi - step) && eq(n(lc[1]), c.lo)
    && eq(a.hi, b.lo) && eq(b.hi, c.lo) && b.lo < b.hi && (q.unit === 'in' ? [a.hi, b.hi].every(Number.isInteger) : true);
}

(async () => {
  /* A child run under another phone clock: only the lock. */
  if (process.env.PK_TEST_ZONE) {
    const Z = await app(Object.assign({}, FULL, { now: Date.parse('2026-12-21T06:59:59Z') }));
    let h = await Z.go('picks');
    ok('before Utah midnight the question is open, on a phone set to another zone', /Open through Dec 20, 2026, Utah time./.test(h) && !/data-pick="s-open\|low"[^>]*disabled/.test(h), h.slice(0, 300));
    Z.setTime(Date.parse('2026-12-21T07:00:00Z'));
    h = await Z.go('picks');
    ok('at 00:00 Utah time it is closed', !/Open through Dec 20, 2026, Utah time./.test(h) && /data-pick="s-open\|low"[^>]*disabled/.test(h));
    finished = true;
    console.log(`test_picks under ${process.env.PK_TEST_ZONE}: ${pass} pass, ${fail} fail`);
    process.exit(fail ? 1 : 0);
  }

  const sw = fs.readFileSync(path.join(DOCS, 'sw.js'), 'utf8');
  const EMOJI = /[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}\u{2B00}-\u{2BFF}]/u;
  const srcPicks = fs.readFileSync(path.join(DOCS, 'picks.js'), 'utf8'), srcStories = fs.readFileSync(path.join(DOCS, 'stories.js'), 'utf8');

  /* 1. The files, the Menu, the routes. */
  ok('no emoji in the new screens', !EMOJI.test(srcPicks) && !EMOJI.test(srcStories));
  ok('sw.js is v59 and lists picks.js, stories.js and the three data files once each',
    /VERSION = 'ranger-hawk-v59'/.test(sw) && ['./picks.js', './stories.js', './data/ut/picks_questions.json', './data/ut/picks_results.json', './data/ut/stories.json'].every(f => (sw.split("'" + f + "'").length - 1) === 1));
  ok('the data files exist and parse', ['picks_questions.json', 'picks_results.json', 'stories.json'].every(f => { try { JSON.parse(fs.readFileSync(path.join(DOCS, 'data', 'ut', f), 'utf8')); return true; } catch (e) { return false; } }));
  let A = await app(FULL);
  ok('index.html loads picks.js and stories.js before go.js and site.js', A.scripts.indexOf('picks.js') > A.scripts.indexOf('roads.js') && A.scripts.indexOf('stories.js') > A.scripts.indexOf('picks.js') && A.scripts.indexOf('stories.js') < A.scripts.indexOf('go.js'));
  ok('the Menu has Picks and Stories', A.run("GO_DEST.some(d => d.id === 'picks' && d.title === 'Picks' && d.tab === 'picks') && GO_DEST.some(d => d.id === 'stories' && d.title === 'Stories' && d.tab === 'stories')"));
  ok('the Menu panel lists both rows', /data-go-d="picks"/.test(A.run('goPanelHtml()')) && /data-go-d="stories"/.test(A.run('goPanelHtml()')));
  ok('typing "picks" or "stories" opens the screen', A.run("goRoute('picks').dest.id") === 'picks' && A.run("goRoute('stories').dest.id") === 'stories' && A.run("goRoute('my picks').dest.id") === 'picks');
  ok('the Menu rows open their screens and set the header title', await (async () => {
    A.run("goOpen(GO_DEST.find(d => d.id === 'picks'), {})"); await A.flush();
    const p = A.run('tab') === 'picks' && A.elements.title.textContent === 'Picks';
    A.run("goOpen(GO_DEST.find(d => d.id === 'stories'), {})"); await A.flush();
    return p && A.run('tab') === 'stories' && A.elements.title.textContent === 'Stories';
  })());
  ok('the bar and the tab list are unchanged: the new screens are Menu-only', A.run("GO_BAR.join()") === 'today,map,fish,seasons' && !A.run("TABS.some(t => t[0] === 'picks' || t[0] === 'stories')"));
  ok('the two screens fetch only their own data files, and only by GET of a data path', A.fetched.filter(u => /picks_|stories/.test(u)).every(u => /^data\/ut\/(picks_questions|picks_results|stories)\.json$/.test(u)));

  /* 2. The picks screen: top, states, lines. */
  let h = await A.go('picks');
  let t = strip(h);
  ok('title is Picks', A.elements.title.textContent === 'Picks');
  ok('the free line is exact', t.includes('Free to play. No entry fee and no prize. Your picks stay on this phone.'));
  ok('the free line is the first thing on the screen', h.indexOf('Free to play.') < h.indexOf('Snow depth at'));
  ok('snow question text', t.includes('Snow depth at Trial Lake SNOTEL on Dec 15, 2026'), t.slice(0, 400));
  ok('lake question text', t.includes('Great Salt Lake south arm level on Mar 1, 2027'));
  ok('reference line for snow comes from snow.json', t.includes('Last read 24 in on Dec 14, 2026'));
  ok('reference line for the lake comes from lake_level.json', t.includes('Last read 4,190.5 ft on Dec 15, 2026'), t);
  ok('three band buttons per question, with the band labels', ['Under 30 in', '30 to 39 in', '40 in or more', 'Below 4,191.1 ft', '4,191.1 to 4,191.5 ft', '4,191.6 ft or higher'].every(l => t.includes(l)) && (h.match(/data-pick="/g) || []).length === 18);
  ok('open: status line', t.includes('Open through Dec 20, 2026, Utah time.'));
  ok('closed: status line', t.includes('Closed. Settles after noon Utah time on Dec 22, 2026.'));
  ok('settled: the agency line, with the right pick', t.includes('USDA NRCS SNOTEL: 35 in on Dec 15, 2026. Your pick: ') === false && t.includes('USDA NRCS SNOTEL: 35 in on Dec 15, 2026.'));
  ok('settled with no pick: "You did not pick."', (t.match(/You did not pick\./g) || []).length === 3);
  ok('settled: a link to the agency data', /<a href="https:\/\/wcc\.sc\.egov\.usda\.gov\/nwcc\/site\?sitenum=828" target="_blank" rel="noopener">USDA NRCS SNOTEL data<\/a>/.test(h));
  ok('the how-settled line is exact', t.includes('How picks are settled: by the value the agency reports when Ranger Hawk first checks after noon Utah time two days after the date. Later corrections by the agency do not change the result.'));
  ok('no tally when nothing settled was picked', !/settled picks right/.test(t));
  ok('nothing is a button for a settled or closed question', !/data-pick="s-(settled|closed)[^"]*"(?![^>]*disabled)/.test(h));

  /* a pick, stored on the phone */
  await A.click({ pick: 's-open|mid' });
  ok('a tap on an open band stores the pick under ha.picks and marks it', JSON.parse(A.store.get('ha.picks'))['s-open'] === 'mid' && /data-pick="s-open\|mid" aria-pressed="true"/.test(A.view()), A.store.get('ha.picks'));
  await A.click({ pick: 's-open|high' });
  ok('another band replaces it', JSON.parse(A.store.get('ha.picks'))['s-open'] === 'high' && /data-pick="s-open\|mid" aria-pressed="false"/.test(A.view()));
  await A.click({ pick: 's-open|high' });
  ok('the chosen band again clears it', !('s-open' in JSON.parse(A.store.get('ha.picks'))));
  await A.click({ pick: 's-closed|low' });
  ok('a tap on a closed question stores nothing', !A.store.has('ha.picks') || !('s-closed' in JSON.parse(A.store.get('ha.picks'))));
  await A.click({ pick: 's-settled-right|mid' });
  ok('a tap on a settled question stores nothing', !A.store.has('ha.picks') || !('s-settled-right' in JSON.parse(A.store.get('ha.picks'))));
  await A.click({ pick: 'nope|mid' });
  ok('a tap on an unknown question changes nothing', !A.store.has('ha.picks') || !('nope' in JSON.parse(A.store.get('ha.picks'))));
  ok('a pick sends nothing: no fetch beyond the first load, no pixel', A.fetched.filter(u => /picks_/.test(u)).length === 2 && A.pixels.length === 0);

  /* settled with a pick: right, wrong; the tally */
  const picksStored = { 's-settled-right': 'mid', 's-settled-wrong': 'mid', 's-settled-none': 'low', 's-open': 'low', 'l-open': 'high' };
  A = await app(Object.assign({}, FULL, { storage: { 'ha.picks': JSON.stringify(picksStored) } }));
  h = await A.go('picks'); t = strip(h);
  ok('settled, picked, right', t.includes('USDA NRCS SNOTEL: 35 in on Dec 15, 2026. Your pick: 30 to 39 in. Right.'), t);
  ok('settled, picked, wrong', t.includes('USDA NRCS SNOTEL: 41 in on Dec 16, 2026. Your pick: 30 to 39 in. Not this time.'));
  ok('a value on a cut point is in the upper band', (() => { A.run(`PK.results['s-settled-right'].value = 30`); return /Your pick: 30 to 39 in\. Right\./.test(strip(A.run('vPicks()'))); })());
  A.run(`PK.results['s-settled-right'].value = 35`);
  ok('the tally counts the settled questions that were picked', strip(A.run('vPicks()')).includes('2 of 3 settled picks right.'), strip(A.run('vPicks()')));
  ok('an open or closed pick is not in the tally', A.run('pkTally(pkRead())').m === 3);
  A.run(`PK.results['s-settled-wrong'].value = 35`); A.run(`PK.results['s-settled-none'].value = 5`);
  ok('all right reads 3 of 3', strip(A.run('vPicks()')).includes('3 of 3 settled picks right.'));
  A = await app(Object.assign({}, FULL, { storage: { 'ha.picks': JSON.stringify({ 's-open': 'low', 's-closed': 'mid' }) } }));
  ok('picks only on open or closed questions: no tally line', !/settled picks right/.test(strip(await A.go('picks'))));
  A = await app(Object.assign({}, FULL, { storage: { 'ha.picks': '{not json' } }));
  ok('a damaged ha.picks is read as no picks', /You did not pick\./.test(strip(await A.go('picks'))));
  A = await app({ questions: null, results: null, snow: null, lake: null, stories: null });
  h = await A.go('picks');
  ok('no questions file: the free line stays and a plain line says there are none', /Free to play\./.test(h) && /No questions right now\./.test(h), h.slice(0, 300));
  A = await app(Object.assign({}, FULL, { snow: null, lake: null }));
  ok('no snow or lake reading on the phone: no reference line, no error', !/Last read/.test(strip(await A.go('picks'))));

  /* the phone's own storage is never used by the new screens, except ha.picks */
  A = await app(FULL); await A.go('picks'); await A.click({ pick: 's-open|low' }); await A.go('stories');
  ok('the only key the new screens write is ha.picks', [...A.store.keys()].every(k => k === 'ha.picks'), [...A.store.keys()].join());

  /* 3. Utah midnight, under this phone's clock; the child runs below do the other clocks. */
  A = await app(Object.assign({}, FULL, { now: Date.parse('2026-12-21T06:59:59Z') }));
  h = await A.go('picks');
  ok('23:59:59 MST the day before: open', /Open through Dec 20, 2026, Utah time./.test(h) && !/data-pick="s-open\|low"[^>]*disabled/.test(h));
  A.setTime(Date.parse('2026-12-21T07:00:00Z')); h = await A.go('picks');
  ok('00:00 MST: closed, and it says when it settles', /Closed\. Settles after noon Utah time on Dec 23, 2026\./.test(strip(h)) && /data-pick="s-open\|low"[^>]*disabled/.test(h));
  ok('00:00 MST: a tap no longer changes the pick', (await A.click({ pick: 's-open|mid' }), !A.store.has('ha.picks') || !('s-open' in JSON.parse(A.store.get('ha.picks')))));
  const edge = (qdate, iso) => { A.setTime(Date.parse(iso)); return A.run(`pkInstant('${qdate}', 0)`) === Date.parse(iso); };
  ok('the instant of Utah midnight across the clock changes', edge('2027-03-14', '2027-03-14T07:00:00Z') && edge('2027-03-15', '2027-03-15T06:00:00Z') && edge('2027-11-07', '2027-11-07T06:00:00Z') && edge('2027-11-08', '2027-11-08T07:00:00Z'));
  ok('date plus two days is a calendar date', A.run("pkPlus('2027-03-12', 2)") === '2027-03-14' && A.run("pkPlus('2026-12-31', 2)") === '2027-01-02' && A.run("pkPlus('2028-02-28', 2)") === '2028-03-01');
  for (const zone of ['Pacific/Auckland', 'UTC', 'America/New_York', 'Asia/Kolkata']) {
    const r = spawnSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { PK_TEST_ZONE: zone }), encoding: 'utf8' });
    ok('the lock falls at Utah midnight on a phone set to ' + zone, r.status === 0 && /0 fail/.test(r.stdout), (r.stdout || '') + (r.stderr || ''));
  }

  /* 4. Band labels agree with lo and hi: the real questions and the fixtures. */
  const real = JSON.parse(fs.readFileSync(path.join(DOCS, 'data', 'ut', 'picks_questions.json'), 'utf8'));
  ok('the first set is six questions: Trial Lake twice and the four gauges and the lake, as asked',
    real.questions.length === 6 && real.questions.map(q => q.id).join() === 'snow-trial-lake-2027-01-01,snow-trial-lake-2027-02-01,snow-smith-and-morehouse-2027-02-01,snow-timpanogos-divide-2027-02-01,snow-donkey-reservoir-2027-02-01,lake-great-salt-lake-south-2027-03-01', real.questions.map(q => q.id).join());
  for (const q of real.questions.concat(QUESTIONS.questions)) ok('band labels agree with lo/hi: ' + q.id, labelAgrees(q), JSON.stringify(q.bands));
  ok('the checker bites: a label off by one is caught', !labelAgrees(Object.assign({}, QUESTIONS.questions[0], { bands: [{ id: 'low', label: 'Under 31 in', lo: null, hi: 30 }, QUESTIONS.questions[0].bands[1], QUESTIONS.questions[0].bands[2]] })));
  ok('every real question has the fields the screen and the builder read', real.questions.every(q => ['id', 'kind', 'site', 'place', 'date', 'unit', 'bands', 'source', 'source_url'].every(k => q[k] != null) && /^\d{4}-\d{2}-\d{2}$/.test(q.date) && /^https:\/\//.test(q.source_url) && ['snow', 'lake'].includes(q.kind) && ['in', 'ft'].includes(q.unit)));
  const snowReal = JSON.parse(fs.readFileSync(path.join(DOCS, 'data', 'ut', 'snow.json'), 'utf8'));
  ok('every snow question\'s gauge is one the app already reads, under the name the app uses', real.questions.filter(q => q.kind === 'snow').every(q => snowReal.stations.some(s => s.station === q.site && s.name === q.place)));
  ok('the lake question is the south arm site the app reads', real.questions.filter(q => q.kind === 'lake').every(q => q.site === '10010000' && JSON.parse(fs.readFileSync(path.join(DOCS, 'data', 'ut', 'lake_level.json'), 'utf8')).sites.some(s => s.site === q.site)));
  ok('question ids are unique', new Set(real.questions.map(q => q.id)).size === real.questions.length);
  A = await app(Object.assign({}, FULL, { questions: real, results: {} }));
  ok('the real questions render, all open before their dates', (await A.go('picks'), (A.view().match(/Open through/g) || []).length === 6));

  /* 5. Stories. */
  A = await app(FULL);
  h = await A.go('stories'); t = strip(h);
  ok('title is Stories', A.elements.title.textContent === 'Stories');
  ok('empty state is exact', t.includes('No stories yet. Yours could be the first.'));
  ok('Send yours, with the lines', t.includes('Send yours') && t.replace(' .', '.').includes('Send your story by email to pete@rangerhawk.com. Ranger Hawk reads every one and publishes some, with your first name only.'), t);
  ok('the mailto link has the subject', h.includes('<a href="mailto:pete@rangerhawk.com?subject=Ranger%20Hawk%20story">pete@rangerhawk.com</a>'), h.slice(h.indexOf('mailto') - 20, h.indexOf('mailto') + 120));
  const BULLETS = ['Leave out exact spots. A unit, a water or a region is enough.', 'Leave out trail camera pictures, and where and when they show an animal.', 'Text only for now. Photos are not published.', 'You must be 13 or older to send a story. A parent can send one for a younger hunter.', 'Before publishing, we take out last names, exact spots and trail camera details.'];
  ok('the five bullets, in order, as one-line list items', BULLETS.every(b => h.includes('<li>' + b + '</li>')) && BULLETS.map(b => h.indexOf(b)).every((p, i, a) => i === 0 || p > a[i - 1]));
  ok('nothing on the screen posts or uploads: no form, no file input, no button', !/<form|type="file"|<input|<textarea|<button/.test(h));
  A = await app(Object.assign({}, FULL, { email: 'stories@example.test' }));
  h = await A.go('stories');
  ok('the address lives in one constant: changing it changes the text and the link, and nothing else holds the old one', h.includes('stories@example.test') && !h.includes('pete@rangerhawk.com') && h.includes('mailto:stories@example.test?subject=Ranger%20Hawk%20story') && (srcStories.match(/pete@rangerhawk\.com/g) || []).length === 1);

  const items = [STORY('old', '2026-11-01', { first_name: 'Ann', region: 'Cache unit' }), STORY('new', '2026-12-10'), STORY('mid', '2026-11-20', { region: 'Strawberry Reservoir' }), STORY('new2', '2026-12-10')];
  A = await app(Object.assign({}, FULL, { stories: { items } }));
  h = await A.go('stories'); t = strip(h);
  ok('no empty state when there are stories', !t.includes('No stories yet.'));
  ok('newest first, the same date in file order', ['story-new"', 'story-new2"', 'story-mid"', 'story-old"'].map(i => h.indexOf('id="' + i)).every((p, i, a) => p > 0 && (i === 0 || p > a[i - 1])));
  ok('title, then first name, region and date, then the paragraphs', t.includes('Title old Ann · Cache unit · Nov 1, 2026 First paragraph of old. Second paragraph of old.'), t);
  ok('the region is left out when there is none', t.includes('Title new Sam · Dec 10, 2026'));
  ok('Send yours still follows the stories', h.indexOf('Send yours') > h.indexOf('id="story-old"'));
  const xss = [STORY('x"><b>', '2026-12-11', { title: '<script>alert(1)</script>', body: ['<img src=x onerror=1>'] })];
  A = await app(Object.assign({}, FULL, { stories: { items: xss } }));
  h = await A.go('stories');
  ok('story text is escaped', !/<script|<img/.test(h) && h.includes('&lt;script&gt;'));
  A = await app(Object.assign({}, FULL, { stories: null }));
  ok('no stories file: the empty state, no error', strip(await A.go('stories')).includes('No stories yet. Yours could be the first.'));

  /* 6. The featured card on Today. */
  const FEAT = (extra = {}) => STORY('feat', '2026-12-12', Object.assign({ title: 'A cold morning on the Wasatch', first_name: 'Dana', featured: true,
    body: ['The first paragraph is a long one that goes on and on about frost on the sagebrush and the sound of boots on frozen ground and the long walk in before light, and about a doe that stood at forty yards and watched without moving at all for ten minutes.', 'Second.'] }, extra));
  A = await app(Object.assign({}, FULL, { stories: { items: [FEAT(), STORY('plain', '2026-12-13')] } }));
  let td = await A.go('today');
  ok('a featured story: one card titled Featured story', (td.match(/Featured story/g) || []).length === 1 && /<div class="sec-title">Featured story<\/div>/.test(td));
  ok('...with the title, first name and date, and the small line', strip(td).includes('A cold morning on the Wasatch Dana · Dec 12, 2026') && strip(td).includes('Chosen by Ranger Hawk.'));
  const ex = /<p class="st-p">([^<]*)<\/p>/.exec(td);
  ok('the first paragraph is cut at a word boundary near 200 characters, with an ellipsis', ex && ex[1].endsWith('&hellip;') && ex[1].replace('&hellip;', '').length <= 200 && ex[1].replace('&hellip;', '').length >= 180 && FEAT().body[0].startsWith(ex[1].replace('&hellip;', '')) && FEAT().body[0][ex[1].replace('&hellip;', '').length] === ' ', ex && ex[1]);
  ok('only the first paragraph', !td.includes('Second.'));
  ok('a short first paragraph is whole, with no ellipsis', (() => { const e = A.run("stExcerpt('Short one.')"); return e.text === 'Short one.' && e.cut === false; })());
  ok('a paragraph of exactly 200 characters is not cut', A.run("stExcerpt('a'.repeat(200))").cut === false && A.run("stExcerpt('word '.repeat(60))").text.length <= 200);
  const at = s => td.indexOf(s);
  ok('it sits after the conditions panel and before the lists', at('class="card cond"') > 0 && at('Featured story') > at('class="card cond"') && at('Featured story') < at('class="t-lists"'));
  ok('the link goes to that story on the Stories screen', /data-story="feat"/.test(td) && (await (async () => { await A.click({ story: 'feat' }); return A.run('tab') === 'stories' && A.view().includes('id="story-feat"'); })()));
  A = await app(Object.assign({}, FULL, { stories: { items: [FEAT({ id: 'a', featured: true, date: '2026-12-01', title: 'Older featured' }), FEAT({ id: 'b', date: '2026-12-12', title: 'Newer featured' })] } }));
  td = await A.go('today');
  ok('two featured: one card, the newest', (td.match(/Featured story/g) || []).length === 1 && td.includes('Newer featured') && !td.includes('Older featured'));

  /* Today is exactly what v55 made when nothing is featured. */
  const todayWith = async stories => { const B = await app(Object.assign({}, FULL, { stories })); return B.go('today'); };
  const baseline = async () => { const B = await app(FULL); B.run("cardFeatured = () => ''"); return B.go('today'); };
  const B0 = await baseline();
  ok('Today with no stories file is the same HTML as with the card removed', (await todayWith(null)) === B0);
  ok('Today with an empty list is the same HTML', (await todayWith({ items: [] })) === B0);
  ok('Today with stories, none featured, is the same HTML', (await todayWith({ items: [STORY('a', '2026-12-01'), STORY('b', '2026-12-02', { featured: false })] })) === B0);
  ok('"featured" must be exactly true: a string does not feature a story', (await todayWith({ items: [STORY('a', '2026-12-01', { featured: 'true' })] })) === B0);
  ok('Today has the lead, the conditions and the lists the baseline has', /class="hero lead"/.test(B0) && /class="card cond"/.test(B0) && /class="t-lists"/.test(B0) && !/Featured story/.test(B0));
  A = await app(Object.assign({}, FULL, { stories: { items: [FEAT()] } }));
  const withCard = await A.go('today');
  ok('with a featured story the only difference is the card', withCard.replace(/<div class="sec-title">Featured story<\/div><div class="card feat">[\s\S]*?Chosen by Ranger Hawk\.<\/p><\/div><\/div>/, '') === B0);

  /* 7. Privacy, counting, and nothing sent. */
  A = await app(FULL);
  const priv = A.run('vPrivacy()');
  ok('Privacy has both new sentences', priv.includes('Your picks are kept on your phone with everything else. Ranger Hawk never sees them.') && priv.includes('If you send a story, it comes to Ranger Hawk by email. If we publish it, we use your first name only, and we never publish the email address or an exact spot.'));
  ok('...in the right sections', priv.indexOf('Your picks are kept on your phone') > priv.indexOf('Kept on your phone') && priv.indexOf('Your picks are kept on your phone') < priv.indexOf('Your location') && priv.indexOf('If you send a story') > priv.indexOf('What leaves your phone') && priv.indexOf('If you send a story') < priv.indexOf('Counting visitors'));
  ok('...and the no-accounts sentence is unchanged', priv.includes('Ranger Hawk has no accounts, no ads and no cookies. Almost everything you do in it stays on your phone.'));
  const staticPrivacy = fs.readFileSync(path.join(DOCS, 'privacy', 'index.html'), 'utf8');
  ok('the website\'s Privacy page carries both sentences too', staticPrivacy.includes('Your picks are kept on your phone with everything else. Ranger Hawk never sees them.') && staticPrivacy.includes('If you send a story, it comes to Ranger Hawk by email.'));
  ok('no GoatCounter event is sent by Picks or Stories', !/siteEvent\s*\(/.test(srcPicks + srcStories));
  A = await app(Object.assign({}, FULL, { counter: 'testcode' }));
  await A.go('picks'); const afterScreen = A.pixels.length; await A.click({ pick: 's-open|low' }); await A.go('stories'); await A.click({ story: 'none' });
  ok('with the counter on, a pick sends nothing: only the generic screen count goes (no /event/)', A.pixels.slice(0).every(u => !/\/event\//.test(u)) && A.pixels.length >= afterScreen);
  ok('the new scripts use no beacon, XHR, WebSocket, form post or new Image', !/sendBeacon|XMLHttpRequest|WebSocket|new Image|method:\s*'POST'|navigator\.share/.test(srcPicks + srcStories));
  ok('every fetch in the new scripts is a data file read from this site', (srcPicks + srcStories).match(/fetch\([^)]*\)/g).every(f => /'data\/' \+ STATE/.test(f)), (srcPicks + srcStories).match(/fetch\([^)]*\)/g).join(' | '));

  finished = true;
  console.log(`test_picks: ${pass} pass, ${fail} fail`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('  ERROR ' + (e && e.stack || e)); process.exit(1); });
