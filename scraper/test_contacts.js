#!/usr/bin/env node
/* Browser-free checks using synthetic contacts, plus one counts-only pass over the real
   file at the end. Run with:
     node scraper/test_contacts.js */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'docs', 'contacts.js'), 'utf8');
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const entry = (extra = {}) => Object.assign({
  ids: ['wia:example', 'dwr:230'], name: 'T Example Ranch', county: 'Example',
  program: 'Walk-In Access', asks: 'Contact the landowner first.', contact: '',
  phones: [], needs_contact: true
}, extra);
function context(fetcher = () => Promise.reject(new Error('no network in tests'))) {
  const calls = [], listeners = [], sheets = [], stats = { renders: 0 };
  const box = {
    console, JSON, Object, Array, String, Number, RegExp, Promise, STATE: 'ut',
    document: { addEventListener(type, listener) { listeners.push({ type, listener }); } },
    fetch(url, options) { calls.push([url, options]); return fetcher(); },
    esc, openSheet(html) { sheets.push(html); }, render() { stats.renders++; }, tab: 'contacts'
  };
  vm.createContext(box);
  vm.runInContext(source + '\n;this.T = { acLoad, acFor, acList, acWords, acBlock, acSheet, acEarlier, acDay, state: () => ({ data: AC, state: acState }) };', box);
  return { T: box.T, calls, listeners, sheets, stats };
}
let pass = 0, fail = 0;
function ok(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { pass++; return; }
  fail++; console.log('  FAIL ' + name);
}
const MUST = 'You must reach the owner before you set foot on this property.';
const settle = () => new Promise(resolve => setImmediate(resolve));

async function run() {
  const { T } = context();
  // This app is a public repository served as a public site. It must never render a
  // landowner's personal number, and must never offer to dial one. The builder redacts
  // them; these tests are the second lock, on the app side.
  const sentence = T.acWords('Call Pat at (435) 555-0142 (text ok)');
  ok('no telephone link is ever made', sentence.includes('tel:'), false);
  ok('words are passed through escaped, not linked', sentence, 'Call Pat at (435) 555-0142 (text ok)');
  const escaped = T.acWords('<script>alert(1)</script> 435-555-0142');
  ok('markup is escaped', [escaped.includes('<script'), escaped.includes('&lt;script&gt;')], [false, true]);
  ok('null words are empty', T.acWords(null), '');

  // Even if a number reached the data despite the builder, the app must not dial it.
  const leaked = T.acBlock(entry({ phones: ['4355550142', '4355550143'], asks: 'Call (435) 555-0142.' }));
  ok('a leaked number makes no call button', /<a class="btn" href="tel:/.test(leaked), false);
  ok('a leaked number makes no telephone link at all', leaked.includes('tel:'), false);

  const needed = T.acBlock(entry());
  ok('a property that needs a call says so', needed.includes(MUST), true);
  ok('and points at UDWR rather than carrying the number', needed.includes('wildlife.utah.gov/walkinaccess'), true);
  ok('no warning when no contact is required', T.acBlock(entry({ needs_contact: false })).includes(MUST), false);

  // UDWR's wording is quoted as UDWR's. The app's own routing line is not.
  const wording = T.acBlock(entry({ contact: 'App routing line', asks: 'Call "first".' }));
  ok('UDWR is quoted only for its own rule text', wording.includes('<b>UDWR says:</b> Call &quot;first&quot;.'), true);
  ok("the app's own line is not attributed to UDWR", wording.indexOf('App routing line'), -1);
  ok('no rule text means no UDWR quote', T.acBlock(entry({ contact: '', asks: '' })).includes('UDWR says:'), false);

  // Words from UDWR's closed Walk-In Access service are quoted apart from its current words, with their date.
  const was = T.acBlock(entry({ asks: 'no camping', earlier: 'Hunters must <call> the landowner.', earlier_read: '2026-10-28' }));
  ok('current words are still quoted as current', was.includes('<b>UDWR says:</b> no camping'), true);
  ok('earlier words are quoted with the day they were last read', was.includes('<b>UDWR said (last read 28 October 2026):</b> Hunters must &lt;call&gt; the landowner.'), true);
  ok('current words come first', was.indexOf('UDWR says:') < was.indexOf('UDWR said'), true);
  ok('an earlier entry says to check, not that the owner must be reached', [was.includes('<b>Check before you go.</b>'), was.includes(MUST)], [true, false]);
  ok('an earlier entry does not claim UDWR publishes the number', was.includes('wildlife.utah.gov/walkinaccess'), false);
  ok('an earlier entry sends the hunter to the DWR office and says it is not legal advice', [was.includes('Call the DWR office for the region and ask before you set foot on this property.'), was.includes('Not legal advice.')], [true, true]);
  ok('an earlier entry makes no telephone link', was.includes('tel:'), false);
  ok('a date that is not a plain date falls back to "earlier", never a wrong day', T.acBlock(entry({ earlier: 'Call first.', earlier_read: '10/28/2026' })).includes('<b>UDWR said earlier:</b> Call first.'), true);
  ok('only a non-empty earlier field makes an earlier entry', [T.acEarlier(entry({ earlier: '' })), T.acEarlier(entry()), T.acEarlier(entry({ earlier: 'x' })), T.acEarlier(null), T.acEarlier(entry({ earlier: true }))], [false, false, true, false, false]);
  ok('dates are read as text, with no clock involved', [T.acDay('2026-10-28'), T.acDay('2026-01-01'), T.acDay('2026-13-01'), T.acDay('2026-10-00'), T.acDay('2026-10-28T00:00:00Z'), T.acDay(null), T.acDay(20261028)], ['28 October 2026', '1 January 2026', '', '', '', '', '']);
  const noNumber = T.acBlock(entry({ number_listed: false }));
  ok('with no number in UDWR\'s listing the app does not say UDWR publishes one', [noNumber.includes(MUST), noNumber.includes('wildlife.utah.gov/walkinaccess'), noNumber.includes('UDWR\'s listing gives no number for this property.')], [true, false, true]);
  ok('a listed number, or a file from before the flag existed, keeps the pointer to UDWR\'s map', [T.acBlock(entry({ number_listed: true })).includes('wildlife.utah.gov/walkinaccess'), T.acBlock(entry()).includes('wildlife.utah.gov/walkinaccess')], [true, true]);

  const sheet = T.acSheet(entry({ name: '<Test>', county: 'A & B', program: 'Test "program"', lat: 40.1, lon: -111.2 }));
  ok('sheet data is escaped', sheet.startsWith('<h3>&lt;Test&gt;</h3><p class="where">A &amp; B County &middot; Test &quot;program&quot;</p>'), true);
  ok('directions use coordinates', sheet.includes('href="https://maps.apple.com/?daddr=40.1,-111.2&dirflg=d"'), true);
  ok('directions precede UDWR words', sheet.indexOf('>Directions</a>') < sheet.indexOf('UDWR says:'), true);
  ok('no position means no directions', T.acSheet(entry()).includes('maps.apple.com'), false);
  ok('partial position means no directions', T.acSheet(entry({ lat: 40.1 })).includes('maps.apple.com'), false);
  ok('coordinates cannot insert markup', T.acSheet(entry({ lat: '40.1" onclick="x', lon: -111.2 })).includes('maps.apple.com'), false);

  const first = entry(), second = entry({ ids: ['dwr:231'], needs_contact: false });
  const third = entry({ ids: ['dwr:232'], needs_contact: true }), fourth = entry({ ids: ['dwr:233'], needs_contact: 'true' });
  const data = { properties: [first, second, third, fourth] };
  let finish;
  const loaded = context(() => new Promise(resolve => { finish = resolve; }));
  ok('before loading the list is empty', loaded.T.acList(), []);
  ok('lookup starts loading and returns null for now', loaded.T.acFor('dwr:230'), null);
  ok('pending state is loading', loaded.T.state().state, 'loading');
  loaded.T.acFor('dwr:0'); loaded.T.acLoad();
  ok('loading starts exactly one fetch with no-cache', loaded.calls, [['data/ut/access_contacts.json', { cache: 'no-cache' }]]);
  finish({ ok: true, json: async () => data });
  await settle();
  ok('successful load is ready and keeps JSON', [loaded.T.state().state, loaded.T.state().data], ['ready', data]);
  ok('both IDs find the same entry', [loaded.T.acFor('dwr:230') === first, loaded.T.acFor('wia:example') === first], [true, true]);
  ok('an unknown ID is null', loaded.T.acFor('dwr:0'), null);
  ok('an inherited object name is not an ID', loaded.T.acFor('toString'), null);
  ok('list keeps only true flags in file order', loaded.T.acList(), [first, third]);
  ok('successful load renders once', loaded.stats.renders, 1);
  await loaded.T.acLoad();
  ok('ready data does not load again', loaded.calls.length, 1);

  ok('one document click listener is registered', loaded.listeners.map(x => x.type), ['click']);
  const click = id => loaded.listeners[0].listener({ target: { closest(selector) { ok('click finds data-ac ancestor', selector, '[data-ac]'); return { dataset: { ac: id } }; } } });
  click('dwr:230');
  ok('nested click opens the matching sheet', loaded.sheets, [loaded.T.acSheet(first)]);
  click('dwr:0');
  loaded.listeners[0].listener({ target: { closest: () => null } });
  ok('unknown or unrelated clicks open nothing', loaded.sheets.length, 1);

  const failed = context();
  ok('nothing loaded and failed fetch starts with an empty list', failed.T.acList(), []);
  await failed.T.acLoad();
  ok('rejected fetch does not throw and has no entries', [failed.T.state(), failed.T.acList(), failed.T.acFor('dwr:230')], [{ data: { properties: [] }, state: 'failed' }, [], null]);
  await failed.T.acLoad();
  ok('failed load also runs only once', failed.calls.length, 1);
  ok('failed load does not render success', failed.stats.renders, 0);
  for (const fetcher of [
    () => { throw new Error('synthetic failure'); },
    async () => ({ ok: false, json: async () => data }),
    async () => ({ ok: true, json: async () => { throw new Error('synthetic parse failure'); } }),
    async () => ({ ok: true, json: async () => ({}) })
  ]) {
    const bad = context(fetcher);
    await bad.T.acLoad();
    ok('failed response stays contained', [bad.T.state().state, bad.T.acList()], ['failed', []]);
  }

  /* The real file, counts only. Each fixed sentence the app prints must be true of the entry it is printed on:
     "UDWR publishes the number" only where UDWR's wording held one, and the dated note only with a date. */
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'data', 'ut', 'access_contacts.json'), 'utf8')).properties;
  const dated = real.filter(e => T.acEarlier(e)), current = real.filter(e => !T.acEarlier(e));
  ok('real file: every entry asks for contact and has one dwr id and a place on the map', real.length > 0 && real.every(e => e.needs_contact === true && e.ids.length >= 1 && e.ids.every(id => /^dwr:\d+$/.test(id)) && Number.isFinite(e.lat) && Number.isFinite(e.lon)), true);
  ok('real file: every dated entry prints its date and the check-first note', dated.every(e => T.acDay(e.earlier_read) !== '' && T.acBlock(e).includes('(last read ' + T.acDay(e.earlier_read) + ')') && T.acBlock(e).includes('Check before you go.') && !T.acBlock(e).includes(MUST)), true);
  ok('real file: the pointer to UDWR\'s map is printed only where UDWR\'s wording held a number', current.every(e => T.acBlock(e).includes('wildlife.utah.gov/walkinaccess') === (e.number_listed === true)), true);
  ok('real file: no entry carries a phone list or a run of seven digits', real.every(e => e.phones.length === 0 && !/\d[\d\s.\-()]{5,}\d/.test(e.asks + ' ' + (e.earlier || ''))), true);
  console.log('  real file: ' + real.length + ' call-first properties, ' + dated.length + ' on UDWR\'s earlier listing');
}
run().catch(() => { fail++; console.log('  FAIL unexpected test exception'); }).then(() => {
  console.log(`${pass} passed, ${fail} failed`);
  process.exitCode = fail ? 1 : 0;
});
