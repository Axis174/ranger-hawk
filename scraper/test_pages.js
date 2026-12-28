#!/usr/bin/env node
/* Checks what scraper/build_pages.js writes: the static pages, the home page's head tags,
   the sitemap and its last-changed dates, llms.txt, the manifest, and docs/robots.txt. It runs
   the build twice, then reads the files back.

       node scraper/test_pages.js
*/
'use strict';
const fs = require('fs'), path = require('path');
const C = require('./pages/content.js');
const B = require('./build_pages.js');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..'), DOCS = path.join(ROOT, 'docs');
const SITE = C.SITE;
const read = rel => fs.readFileSync(path.join(DOCS, rel), 'utf8');
const exists = rel => fs.existsSync(path.join(DOCS, rel));
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&mdash;/g, '—').replace(/&amp;/g, '&');
/* Stop the build on one Utah date even if the tests cross midnight. The builder
   receives the date explicitly, so the determinism check is about that date's
   pages rather than two separate readings of the clock. */
const BUILD_DATE = (() => {
  const p = {};
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date()).forEach(x => { p[x.type] = x.value; });
  return p.year + '-' + p.month + '-' + p.day;
})();

/* The last-changed dates as they stood before any build here. No test build may change this file;
   the blocks that damage it on purpose put these bytes back. */
const DATES_FILE = path.join(DOCS, 'data/ut/page_dates.json');
const DATES_AT_START = fs.existsSync(DATES_FILE) ? fs.readFileSync(DATES_FILE) : null;

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; return; }
  fail++; console.log('  FAIL ' + name + (detail ? '\n       got ' + detail : ''));
}
const short = s => { s = String(s); return s.length > 140 ? s.slice(0, 137) + '...' : s; };

/* ---------------------------------------------------------------- build twice */
let counts, site, fishing, hunting, generated, unitGenerated, dirGenerated, speciesGenerated, builtDate, pageDates, built = {};
try {
  const first = B.build({ date: BUILD_DATE });
  counts = first.counts;
  builtDate = first.date;
  pageDates = first.pageDates;
  const snap = {};
  first.files.forEach(f => { snap[f] = fs.readFileSync(path.join(ROOT, f)); });
  const second = B.build({ date: BUILD_DATE });
  ok('the build writes the same files twice', JSON.stringify(first.files) === JSON.stringify(second.files));
  const differ = second.files.filter(f => !snap[f] || !snap[f].equals(fs.readFileSync(path.join(ROOT, f))));
  ok('the build is deterministic: a second run writes identical bytes', differ.length === 0, differ.join(', '));
  built = snap;
  site = B.loadSite();
  fishing = B.loadFishing(BUILD_DATE);
  generated = first.fishing;
  hunting = B.loadUnits(BUILD_DATE);
  unitGenerated = first.hunting;
  dirGenerated = first.directory;
  speciesGenerated = first.species;
} catch (e) {
  console.log('  FAIL the build did not run: ' + e.message);
  console.log('0 passed, 1 failed');
  process.exit(1);
}
const fill = s => String(s).replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m, k) => String(k === 'hunt_year' ? hunting.config.hunt_year : counts[k]));
const refresh = B.refreshDate(), refreshHuman = B.humanDate(refresh);

/* ------------------------------------------------------------------ helpers */
const entities = s => unesc(s);
function metaContent(html, attr, name) {
  const re = new RegExp('<meta ' + attr + '="' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '" content="([^"]*)">', 'g');
  return [...html.matchAll(re)].map(m => entities(m[1]));
}
const linkHrefs = (html, rel) => [...html.matchAll(new RegExp('<link rel="' + rel + '"[^>]*href="([^"]*)"', 'g'))].map(m => m[1]);
function ldBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">\n([\s\S]*?)\n<\/script>/g)].map(m => m[1]);
}
function pngSize(rel) {
  const b = fs.readFileSync(path.join(DOCS, rel));
  if (b.slice(1, 4).toString() !== 'PNG') return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
const fileForUrl = u => {
  const url = new URL(u, SITE + '/');
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  return p.replace(/^\//, '');
};
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
function balanced(html) {
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<script\b[\s\S]*?<\/script>/g, '<script></script>');
  const stack = [];
  for (const m of body.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g)) {
    const closing = m[1] === '/', name = m[2].toLowerCase();
    if (VOID.has(name)) continue;
    if (!closing) { stack.push(name); continue; }
    const top = stack.pop();
    if (top !== name) return `</${name}> closes <${top || 'nothing'}> at offset ${m.index}`;
  }
  return stack.length ? 'unclosed <' + stack[stack.length - 1] + '>' : '';
}

/* ----------------------------------------------------------- what to expect */
const ARTICLES = [['hunting', C.HUNTING], ['fishing', C.FISHING]].concat(C.ABOUT ? [['about', Object.assign({ path: '/about/' }, C.ABOUT)]] : []);
const EMBEDS = [['privacy', C.PRIVACY, site.privacy, 'Privacy'], ['money', C.MONEY, site.money, 'How Ranger Hawk makes money']]
  .concat(C.DIRECTORY ? [['directory', C.DIRECTORY, site.directory, 'Utah outdoor directory']] : []);
const STATIC = ARTICLES.map(([k, c]) => ({ key: k, c, kind: 'article' })).concat(EMBEDS.map(([k, c, body, h1]) => ({ key: k, c, kind: 'embed', body, h1 })));
const fileOf = p => p.replace(/^\/|\/$/g, '') + '/index.html';
const DESC = d => fill(d.c.description || d.c.lead);
const ALL_PAGES = [{ key: 'home', file: 'index.html', url: SITE + '/', title: C.HOME.title, desc: C.ONE_LINE }]
  .concat(STATIC.map(d => ({ key: d.key, file: fileOf(d.c.path), url: SITE + d.c.path, title: d.c.title, desc: DESC(d), d })));

/* Expectations below come from the input fields. They deliberately do not use
   fishingPages()'s lead, metadata or Source strings as their expected values. */
const R = fishing.rules, P = fishing.places;
const countyNames = e => (e.counties || [e.county]).concat((P.extra_counties || {})[e.id] || []);
/* How a page says its counties, from the fields: the sheet header's words (fishing.js, sheetFishWater).
   One county reads "Summit County"; several read "Summit, Utah, Wasatch counties". */
const countyLine = names => names.join(', ') + (names.length > 1 ? ' counties' : ' County');
const keptChanges = (id, loader = fishing) => loader.rules.amendments.filter(a =>
  (a.community ? 'community:' + a.community : a.water) === id && ['on', 'later'].includes(loader.amendState(a).k)
).sort((a, b) => a.from.localeCompare(b.from));
const longDate = iso => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
};
const WATER_PAGES = R.waters.filter(w => w.kind === 'water' || (w.kind === 'notice' && keptChanges(w.id).length))
  .map(w => ({ kind: w.kind, id: w.id, entry: w, path: '/fishing/waters/' + w.id + '/', page: w.page }));
const TWIN_IDS = new Set(R.waters.filter(w => w.kind === 'water').map(w => w.id));
const COMMUNITY_PAGES = R.community.members.filter(m => !TWIN_IDS.has(m.id))
  .map(m => ({ kind: 'community', id: 'community:' + m.id, entry: m, path: '/fishing/community/' + m.id + '/', page: R.community.page }));
const FISH_PAGES = WATER_PAGES.concat(COMMUNITY_PAGES);
const FISH_FILES = ['fishing/waters/index.html'].concat(FISH_PAGES.map(p => fileOf(p.path)));
const UNIT_ROWS = Object.values(hunting.HU.hunts).flat();
const UNIT_PAGES = hunting.UNITS.filter(u => UNIT_ROWS.some(r => r.boundary_id === u.id))
  .map(u => ({ id: u.id, name: u.n, slug: hunting.HU.slugs[u.n], path: '/hunting/units/' + hunting.HU.slugs[u.n] + '/' }));
const UNIT_FILES = ['hunting/units/index.html'].concat(UNIT_PAGES.map(p => fileOf(p.path)));
const INDEXES = [C.FISHING.waterIndex, C.HUNTING.unitIndex];
/* Directory category pages (SEO run, 2026-12-21), from the input fields: directory.json and content.js
   (DIRECTORY.categories). A category with at least three listings has a page at /directory/<slug>/. Listings
   are A to Z by name the way the screen sorts them (docs/directory.js, dirSort). */
const DIRJ = JSON.parse(read('data/ut/directory.json')), DIR_MIN = 3;
const dirItemsOf = id => DIRJ.items.filter(it => it.category === id).sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
const DIR_PAGES = C.DIRECTORY ? DIRJ.categories.filter(c => dirItemsOf(c.id).length >= DIR_MIN).map(c => ({ id: c.id, title: c.title,
  w: C.DIRECTORY.categories[c.id], items: dirItemsOf(c.id), path: C.DIRECTORY.path + C.DIRECTORY.categories[c.id].slug + '/' })) : [];
const DIR_FILES = DIR_PAGES.map(p => fileOf(p.path));
/* Species lists (SEO run, 2026-12-21), from the hunt-list rows: a species has a page when a hunt list names it
   on at least one unit page, at /hunting/species/<slug>/, its units A to Z, in the app's species order (H_SPECIES). */
const SI = C.HUNTING.speciesIndex;
const unitSpecies = u => new Set(UNIT_ROWS.filter(r => r.boundary_id === u.id).map(r => r.species));
const SPECIES_PAGES = SI ? hunting.species.map(sp => ({ sp, units: UNIT_PAGES.filter(u => unitSpecies(u).has(sp)).sort((a, b) => a.name.localeCompare(b.name, 'en-US')) }))
  .filter(x => x.units.length).map(x => Object.assign(x, { w: SI.species[x.sp], path: '/hunting/species/' + SI.species[x.sp].slug + '/' })) : [];
const SPECIES_FILES = SPECIES_PAGES.map(p => fileOf(p.path));
/* The state fish records page (SEO plan I12, 2026-12-23), from docs/data/ut/records.json. */
const REC = C.FISHING.records, RECJ = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'data', 'ut', 'records.json'), 'utf8'));
const REC_FILE = fileOf(REC.path), REC_FILES = [REC_FILE];
const speciesFill = (t, p) => fill(t.split('{units}').join(String(p.units.length)).split('{noun}').join(p.w.noun));
const DIR_CATLIST = '<section>\n<h2>' + (C.DIRECTORY ? esc(C.DIRECTORY.categoryList) : '') + '</h2>\n<ul class="links">\n' +
  DIR_PAGES.map(p => `<li><a href="${p.path}">${esc(p.title)}</a></li>`).join('\n') + '\n</ul>\n</section>';
const DETAIL_FILES = FISH_FILES.concat(UNIT_FILES);
/* The statewide table a page shows is the app's: fishing.js drops the 'community' row (the community rules
   speak for it) and the 'kokanee' row (folded into the trout row, "Trout, kokanee salmon and Arctic grayling"). */
const DROPPED_ROWS = R.statewide.limits.filter(l => l.row === 'community' || l.row === 'kokanee');
const APP_ROWS = R.statewide.limits.filter(l => l.row !== 'community' && l.row !== 'kokanee');
const plain = html => unesc(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
/* The lead's second exception covers these UDWR fields, wherever nested. Keep
   their paths and rule ids for the hand-back; heads and all other prose stay
   swept. Longest first avoids removing only part of a longer quoted string.
   The third adds everything UDWR's list contributes that a page can print
   (fishing_notices.json): fStale prints a notice's title, a notice's text lines are
   printed by fEntryHtml and fStale, and the list's other lines (headings and closing
   lines, other[]) are what fStale prints as "New on it" when they are new. All of it is
   UDWR's text exactly as a rule is, and it arrives overnight, so it must never stop the
   night's refresh. */
function quotedRuleFields(rules, notices) {
  const out = [];
  const add = (text, field, id) => { if (typeof text === 'string' && text) out.push({ text, field, id: id || null }); };
  const rule = (r, field) => {
    add(r.text, field + '.text', r.id);
    (r.items || []).forEach((text, i) => add(text, field + '.items[' + i + ']', r.id));
  };
  const walk = (v, field) => {
    if (!v || typeof v !== 'object') return;
    if (Array.isArray(v.rules)) v.rules.forEach((r, i) => rule(r, field + '.rules[' + i + ']'));
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, field + '[' + i + ']'));
    else Object.entries(v).forEach(([key, x]) => walk(x, field ? field + '.' + key : key));
  };
  walk(rules, '');
  ((rules.spear || {}).general || []).forEach((r, i) => rule(r, 'spear.general[' + i + ']'));
  ((rules.community || {}).notes || []).forEach((r, i) => add(r.text, 'community.notes[' + i + '].text', r.id));
  add((rules.community || {}).intro, 'community.intro');
  const strings = (v, field) => {
    if (typeof v === 'string') add(v, field);
    else if (Array.isArray(v)) v.forEach((x, i) => strings(x, field + '[' + i + ']'));
    else if (v && typeof v === 'object') Object.entries(v).forEach(([key, x]) => strings(x, field + '.' + key));
  };
  strings(rules.rows || [], 'rows');
  strings((rules.statewide || {}).limits || [], 'statewide.limits');
  ((notices || {}).notices || []).forEach((n, i) => {
    add(n.title, 'notices[' + i + '].title', n.slug);
    (n.text || []).forEach((line, j) => add(line[1], 'notices[' + i + '].text[' + j + ']', n.slug));
  });
  ((notices || {}).other || []).forEach((line, i) => add(line[1], 'notices.other[' + i + ']'));
  return out.sort((a, b) => b.text.length - a.text.length);
}
const RULE_FIELDS = quotedRuleFields(R, fishing.notices);
const ruleTexts = fields => [...new Set(fields.map(f => f.text))].sort((a, b) => b.length - a.length);
const RULE_TEXTS = ruleTexts(RULE_FIELDS);
function withoutQuotedRules(html, quotes = RULE_TEXTS, intro = R.community.intro) {
  const remove = text => quotes.reduce((s, quote) => s.split(esc(quote)).join(' '), text);
  /* Remove exact escaped quotes only where the renderer prints rules or table
     values. A matching string in a lead, title, head, index, banner or footer
     must still fail. Nested date spans contain Ranger Hawk's own wording.
     The banners that may hold UDWR's words are the four that print what UDWR's list
     contributes (last replace below): a notice for this water (its text lines), the
     list of changes not yet built in (their titles), a reworded notice (its title and
     lines) and the list that is not the list the rules were built from ("New on it":
     lines of other[]). Only the exact UDWR strings go from those; the banner's own
     sentences stay swept. */
  return html.replace(/(<span class="ftext">)([\s\S]*?)(<\/span>)/g, (_, start, body, end) => {
    const at = body.indexOf('<span');
    return start + (at < 0 ? remove(body) : remove(body.slice(0, at)) + body.slice(at)) + end;
  }).replace(/(<table class="flim(?: chg)?">)([\s\S]*?)(<\/table>)/g, (_, start, body, end) =>
    start + body.replace(/(<td>)([^<]*)([\s\S]*?<\/td>)/g, (__, td, value, rest) => td + remove(value) + rest) + end
  ).replace(/(<div class="fwhere">)([\s\S]*?)(<\/div>)/g, (_, start, body, end) =>
    start + (quotes.includes(intro) && body === esc(intro) ? ' ' : body) + end
  ).replace(/(<div class="fbtext">)([\s\S]*?)(<\/div>)/g, (_, start, body, end) =>
    start + (FORECASTS.has(body) ? ' ' : body) + end
  ).replace(/(<div class="warnbox fbad"[^>]*>)(<b>UDWR(?: has (?:posted|reworded)|'s list of fishing changes)[\s\S]*?)(<\/div>)/g, (_, start, body, end) =>
    start + remove(body) + end);
}
/* DWR's own forecasts (docs/data/ut/fishing_reports.json) are printed whole and word for word in one place,
   the .fbtext box. They arrive overnight as the notices do, so a word in one must never stop the night's
   refresh. Only a box holding exactly one of them, as the app prints it, is left out of the sweeps. */
const FORECASTS = new Set(Object.values((fishing.reports || { waters: {} }).waters).filter(w => w.f && w.f.t).map(w => fishing.reportText(w.f.t)));
const WORDS = /\b(official(?:ly)?|verified|licensed|endorsed|certified|guarantee[ds]?)\b/gi;
const wordingHits = text => [...text.matchAll(WORDS)].filter(m => !(m[1].toLowerCase() === 'endorsed' &&
  /not part of,? or endorsed by$/.test(text.slice(Math.max(0, m.index - 20), m.index + m[1].length + 3))));
/* What a page says about the clock outside UDWR's words: the visible text, with the quoted UDWR strings removed. */
const TEMPORAL = /\b(now|today|days left|tomorrow|Last day today)\b/gi;
const temporalHits = (html, quotes) => plain(withoutQuotedRules(html, quotes)).match(TEMPORAL) || [];

/* Only source fields in the unit sheet's actual output positions are exempt.
   General-season sentences, metadata, the index, Sources and footer stay swept. */
function withoutUnitQuotes(html, loader = hunting) {
  const rows = Object.values(loader.HU.hunts).flat();
  const descriptions = new Set(rows.filter(r => typeof r.description === 'string' && r.description.trim()).map(r => esc(r.description)));
  const headings = new Set(rows.flatMap(r => [esc(r.type), esc(r.type) + ' &middot; ' + esc(r.species)]));
  const drawn = new Map(loader.HT.hunts.map(h => [esc(h.code + (h.marks || []).join('')) + ' &middot; ' + esc(h.name), h]));
  const general = new Map(), fallback = new Map();
  for (const r of rows) {
    const gr = loader.generalRows(r);
    for (const g of gr) general.set(esc(g.t), esc(r.unit));
    if (!gr.length && !loader.tableHunts(r).length) fallback.set(esc(r.unit), esc(r.season));
  }
  return html.replace(/(<p class="fine" style="padding:0 16px[^\"]*">)([^<]*)(<\/p>)/g,
    (_, start, body, end) => start + (descriptions.has(body) ? ' ' : body) + end)
    .replace(/(<div class="sec-title" style="padding:0 16px">)([^<]*)(<\/div>)/g,
      (_, start, body, end) => start + (headings.has(body) ? ' ' : body) + end)
    .replace(/(<div class="row"[^>]*><span class="pill"><\/span><span><span class="t">)([^<]*)(<\/span><span class="s">)([\s\S]*?)(<\/span><\/span><span class="v">)/g,
      (_, start, title, middle, detail, end) => {
        const hunt = drawn.get(title);
        if (hunt) {
          title = ' &middot; ';
          const kind = esc(hunt.hunt_type || '');
          if (kind && detail.startsWith(kind)) detail = ' ' + detail.slice(kind.length);
          detail = detail.split(esc(hunt.code + (hunt.marks || []).join(''))).join(' ');
        } else if (fallback.has(title) && detail === fallback.get(title)) {
          title = detail = ' ';
        } else if (general.has(title)) {
          const unit = general.get(title);
          if (unit && title.endsWith(unit)) title = title.slice(0, -unit.length) + ' ';
        }
        return start + title + middle + detail + end;
      });
}
const unitTemporalHits = (html, loader) => plain(withoutUnitQuotes(html, loader)).match(TEMPORAL) || [];

/* ------------------------------------- UDWR quotes versus Ranger Hawk claims */
{
  const synthetic = B.loadFishing(BUILD_DATE), id = 'flaming-gorge-reservoir-daggett';
  const rule = { id: 'synthetic-quote', head: 'A synthetic heading', page: 9, waters: [id], fx: [{ t: 'info' }],
    text: 'A synthetic official and licensed rule, now and today, with <fish> & water.',
    items: ['A synthetic official and licensed bullet, now and today, with <fish> & water.'] };
  synthetic.rules.statewide.rules.push(rule);
  const unused = 'An unprinted official and licensed UDWR string.';
  synthetic.rules.statewide.rules.push({ id: 'synthetic-unused', text: unused, items: [], waters: [], fx: [{ t: 'info' }] });
  /* The notices UDWR lists are collected too: if one is unread tonight, this sheet prints it, and it is UDWR's text. */
  const fields = quotedRuleFields(synthetic.rules, synthetic.notices), quotes = ruleTexts(fields);
  const sheet = synthetic.render(id);
  const page = '<title>A synthetic title</title><p class="lead">A synthetic lead</p>' + sheet;
  const stripped = withoutQuotedRules(page, quotes, synthetic.rules.community.intro);
  ok('UDWR sweep exception: synthetic rule text and bullet are escaped and verbatim on the page',
    page.includes(esc(rule.text)) && page.includes(esc(rule.items[0])));
  ok('UDWR sweep exception: quoted official/licensed text and bullet pass the wording sweep', wordingHits(stripped).length === 0);
  ok('UDWR sweep exception: quoted now/today text and bullet pass the temporal sweep', !/\b(now|today|days left|tomorrow)\b/i.test(plain(stripped)));
  for (const [where, html] of [
    ['lead', '<p class="lead">official licensed</p>'],
    ['title', '<title>official licensed</title>'],
    ['index', '<li><a href="/fishing/waters/">official licensed</a></li>'],
  ]) {
    ok('UDWR sweep exception: official/licensed in a ' + where + ' still fail',
      wordingHits(withoutQuotedRules(html + sheet, quotes)).length === 2);
  }
  rule.head = 'official licensed';
  ok('UDWR sweep exception: official/licensed in rules[].head still fail',
    wordingHits(withoutQuotedRules(synthetic.render(id), quotes)).length === 2);
  ok('UDWR sweep exception: unprinted UDWR text exempts nothing, even an identical lead',
    !sheet.includes(esc(unused)) && wordingHits(withoutQuotedRules('<p class="lead">' + esc(unused) + '</p>' + sheet, quotes)).length === 2);
  for (const [where, html] of [
    ['title', '<title>' + esc(rule.text) + '</title>'],
    ['head', '<span class="ftopic">' + esc(rule.text) + '</span>'],
    ['index', '<li>' + esc(rule.items[0]) + '</li>'],
  ]) {
    ok('UDWR sweep exception: an identical quote in a Ranger Hawk ' + where + ' still fails',
      wordingHits(withoutQuotedRules(html + sheet, quotes)).length === 2);
  }
  const collected = new Set(RULE_FIELDS.map(f => f.field));
  ok('UDWR sweep exception: items, notes, intro and both table arrays are collected',
    ['statewide.rules[7].items[1]', 'community.notes[0].text', 'community.intro', 'rows[0].name', 'statewide.limits[0].limit'].every(f => collected.has(f)));
  ok('UDWR sweep exception: emergency and spearfishing rule text stays covered',
    ['amendments[0].rules[0].text', 'spear.general[0].text', 'spear.sections[2].entries[2].rules[0].text'].every(f => collected.has(f)));
  ok('UDWR sweep exception: no rules[].head receives an exemption', RULE_FIELDS.every(f => !f.field.endsWith('.head')));
}

/* -------------------------- UDWR's listed notices versus Ranger Hawk claims */
{
  /* A notice UDWR lists but nobody has read into the rules yet is printed word for word, and one that
     arrives overnight must not stop the night's refresh because it says "now", "today", "official" or
     "licensed". Three notices, each printed the way the renderer prints one: unread and named for this
     water (its text lines are printed on the sheet); unread and for another water (its title is
     printed in the list of changes not yet built in); read into the rules and since reworded (its
     title and lines are printed in the reworded banner). The list's own lines (other[]) are printed
     as "New on it" when the rules have not seen them: one new heading, and one the rules have seen
     (which is not printed and so exempts nothing). */
  const synthetic = B.loadFishing(BUILD_DATE), id = 'flaming-gorge-reservoir-daggett';
  const water = synthetic.rules.waters.find(w => w.id === id), county = water.counties[0];
  const said = 'official, licensed, now and today';
  const notice = (slug, name, c, lines) => ({ slug, url: 'https://wildlife.utah.gov/pdf/guidebooks/emergency-changes/' + slug + '.pdf', title: name + ' (' + c + ' County): ' + said,
    name, county: c, text: lines, from: '2026-10-01', until: '2026-12-31', sha: 'after', pdf_sha: 'after', pdf_bytes: 1 });
  const here = notice('synthetic-here', water.name, county, [['p', 'A synthetic official and licensed notice, in force now and today, with <fish> & water.'], ['li', 'A synthetic bullet: official, licensed, now, today.']]);
  const elsewhere = notice('synthetic-elsewhere', 'Synthetic Other Water', 'Nowhere', [['p', 'A synthetic official and licensed notice for another water, now and today.']]);
  const reworded = notice('synthetic-reworded', 'Synthetic Third Water', 'Nowhere', [['p', 'A synthetic official and licensed reworded notice, now and today.'], ['li', 'A synthetic reworded bullet: official, licensed, now, today.']]);
  synthetic.notices.notices.push(here, elsewhere, reworded);
  const fresh = 'Synthetic heading: official changes are in force now', seen = 'Seen heading: official, in force now';
  synthetic.notices.other = (synthetic.notices.other || []).concat([['h', fresh], ['h', seen]]);
  synthetic.rules._notices_other = (synthetic.rules._notices_other || []).concat([seen]);
  synthetic.rules.amendments.push({ notice: reworded.slug, url: reworded.url, name: reworded.name, county: reworded.county, water: 'synthetic-nowhere', from: '2020-01-01', until: '2020-01-02', last_day: '2020-01-02', direction: 'less', rules: [], sha: 'before', pdf_sha: 'before' });
  const quotes = ruleTexts(quotedRuleFields(synthetic.rules, synthetic.notices)), without = ruleTexts(quotedRuleFields(synthetic.rules));
  /* Every notice and every line the real list has, but not the two synthetic list lines: what still fails is theirs alone. */
  const noSynthetic = ruleTexts(quotedRuleFields(synthetic.rules, { notices: synthetic.notices.notices, other: fishing.notices.other }));
  const sheet = synthetic.render(id), page = '<title>A synthetic title</title><p class="lead">A synthetic lead</p>' + sheet;
  const printed = [...here.text.map(t => t[1]), elsewhere.title, reworded.title, ...reworded.text.map(t => t[1])];
  ok('UDWR notice exception: the three notices are printed escaped and verbatim, as UDWR wrote them', printed.every(t => sheet.includes(esc(t))) && sheet.includes('&lt;fish&gt; &amp; water.'));
  ok('UDWR notice exception: the other notice\'s text and this water\'s title are not printed, so they exempt nothing', !sheet.includes(esc(elsewhere.text[0][1])) && !sheet.includes(esc(here.title)));
  ok('UDWR notice exception: without the exemption the same page fails both sweeps', wordingHits(withoutQuotedRules(page, without)).length > 0 && temporalHits(page, without).length > 0);
  ok('UDWR notice exception: with it, official/licensed pass the wording sweep', wordingHits(withoutQuotedRules(page, quotes)).length === 0);
  ok('UDWR notice exception: with it, now/today pass the clock sweep', temporalHits(page, quotes).length === 0, temporalHits(page, quotes).join(', '));
  ok('UDWR notice exception: a new line on UDWR\'s list is printed as "New on it", escaped and verbatim; a line the rules have seen is not printed', sheet.includes('New on it:') && sheet.includes('"' + esc(fresh) + '"') && !sheet.includes(esc(seen)));
  ok('UDWR notice exception: without the new synthetic list line exempted, that line alone still fails (one official, one now)', wordingHits(withoutQuotedRules(page, noSynthetic)).length === 1 && temporalHits(page, noSynthetic).length === 1);
  const claim = 'Ranger Hawk is official and licensed, now and today';
  for (const [where, html, words = 2, clock = 2] of [
    ['lead', '<p class="lead">' + claim + '</p>'],
    ['title', '<title>' + claim + '</title>'],
    ['index', '<li><a href="/fishing/waters/">' + claim + '</a></li>'],
    ['sentence in a notice banner', '<div class="warnbox fbad" style="margin:12px 16px 0"><b>UDWR has posted a change for this water that is not built into the rules below.</b> ' + claim + '.</div>'],
    ['sentence in the banner for a changed list', '<div class="warnbox fbad" style="margin:12px 16px 0"><b>UDWR\'s list of fishing changes is not the list these rules were built from.</b> ' + claim + '.</div>'],
    ['lead that repeats a printed notice line', '<p class="lead">' + esc(here.text[0][1]) + '</p>'],
    ['lead that repeats a notice line that is not printed', '<p class="lead">' + esc(elsewhere.text[0][1]) + '</p>'],
    ['lead that repeats a new line of UDWR\'s list', '<p class="lead">' + esc(fresh) + '</p>', 1, 1],
    ['lead that repeats a line of UDWR\'s list that is not printed', '<p class="lead">' + esc(seen) + '</p>', 1, 1],
  ]) {
    ok('UDWR notice exception: official/licensed in a Ranger Hawk ' + where + ' still fail the wording sweep', wordingHits(withoutQuotedRules(html + sheet, quotes)).length === words);
    ok('UDWR notice exception: now/today in a Ranger Hawk ' + where + ' still fail the clock sweep', temporalHits(html + sheet, quotes).length === clock);
  }
  const fields = RULE_FIELDS.map(f => f.field), listed = (fishing.notices.notices || []), others = (fishing.notices.other || []);
  ok('UDWR notice exception: every listed notice\'s title and text lines, and every other line of UDWR\'s list, are collected', listed.every((n, i) => (!n.title || fields.includes('notices[' + i + '].title')) && (n.text || []).every((t, j) => !t[1] || fields.includes('notices[' + i + '].text[' + j + ']'))) && others.every((line, i) => !line[1] || fields.includes('notices.other[' + i + ']')));
}

/* ---------------------------------------- pages drawn by the fishing renderer */
{
  const builtPaths = generated.pages.map(p => p.path).sort(), expectedPaths = FISH_PAGES.map(p => p.path).sort();
  ok('water pages: exactly the data-selected water, notice and community paths', JSON.stringify(builtPaths) === JSON.stringify(expectedPaths));
  ok('water pages: the build date is the explicit Utah date', BUILD_DATE === builtDate);
  const byKind = kind => FISH_PAGES.filter(p => p.kind === kind).length;
  console.log('  water pages: ' + byKind('water') + ' water, ' + byKind('notice') + ' notice, ' + byKind('community') + ' community; as of noon ' + BUILD_DATE);

  for (const p of FISH_PAGES) {
    const f = fileOf(p.path), n = p.id + ': ', e = p.entry, where = countyLine(countyNames(e)), changes = keptChanges(p.id);
    ok(n + 'the static page exists', exists(f));
    if (!exists(f)) continue;
    const html = read(f), text = plain(html), url = SITE + p.path;
    const lead = p.kind === 'notice'
      ? `${e.name}, ${where}. The ${R._edition.year} Utah fishing guidebook has no entry of its own for this water; these are Utah DWR's emergency change for it and the statewide limits, as of noon, ${longDate(BUILD_DATE)}. Apart from the emergency change, the statewide rules apply.`
      : `${e.name}, ${where}. Utah DWR's rules for this ${p.kind === 'community' ? 'community fishing water' : 'water'} from the ${R._edition.year} Utah fishing guidebook, page ${p.page}, with the statewide limits and any emergency change in force, as of noon, ${longDate(BUILD_DATE)}.`;
    let title = `${e.name} fishing rules, ${where}, Utah | Ranger Hawk`;
    if (title.length > 70) title = `${e.name} fishing rules, ${where} | Ranger Hawk`;
    let description = p.kind === 'notice'
      ? `Utah DWR's emergency change for ${e.name} (${where}), with the ${R._edition.year} statewide fishing limits.`
      : p.kind === 'community'
        ? `Utah DWR's ${R._edition.year} rules for ${e.name} (${where}), a community fishing water: the community rules, the statewide limits and any emergency change in force.`
        : `Utah DWR's ${R._edition.year} fishing rules for ${e.name} (${where}): its own rules, the statewide limits and any emergency change in force.`;
    if (description.length > 160) description = description.replace(` (${where})`, '');
    ok(n + 'one guidebook-name h1 and the exact field-built lead', (html.match(/<h1>/g) || []).length === 1 && html.includes('<h1>' + esc(e.name) + '</h1>') && html.includes('<p class="lead">' + esc(lead) + '</p>'));
    ok(n + 'the static sheet appears unchanged after the lead', html.includes(esc(lead) + '</p>\n' + fishing.render(p.id)));
    ok(n + 'all own rules and stretch labels are escaped and verbatim', (e.reaches || []).every(reach => (reach.rules || []).every(rule => html.includes(esc(rule.text))) && (!reach.where || html.includes(esc(reach.where)))));
    const member = R.community.members.find(m => m.id === e.id);
    ok(n + 'community pages and the twin carry every shared rule and applicable note', !member || R.community.rules.concat((R.community.notes || []).filter(note => (note.members || []).includes(member.id))).every(rule => html.includes(esc(rule.text))));
    const tables = [...html.matchAll(/<table class="flim(?: chg)?">([\s\S]*?)<\/table>/g)].map(m => m[1]).join('');
    const rows = [...tables.matchAll(/<tr><td>([\s\S]*?)<\/td><td>([\s\S]*?)<\/td><\/tr>/g)];
    ok(n + 'the ' + APP_ROWS.length + ' statewide rows the app shows appear once with the statewide figure, and no others', rows.length === APP_ROWS.length && APP_ROWS.every(l => rows.filter(row => row[1].startsWith(esc(l.name)) && plain(row[2]).replace(/^statewide: /, '') === l.limit).length === 1), rows.length + ' rows');
    ok(n + 'the kokanee and community rows appear in no table (the app folds them into the trout row and the community rules)', DROPPED_ROWS.length === 2 && DROPPED_ROWS.every(l => !rows.some(row => row[1].startsWith(esc(l.name)))), rows.map(row => plain(row[1])).join(' | '));
    const temporal = temporalHits(html);
    ok(n + 'no relative clock wording outside verbatim rules', temporal.length === 0, temporal.join(', '));
    ok(n + 'no buttons, app data attributes, external scripts or executable JavaScript', !/<button\b|\bdata-fw\b|\bdata-fp\b|<script[^>]*\bsrc\s*=/i.test(html) && (html.match(/<script\b[^>]*>/g) || []).every(t => t === '<script type="application/ld+json">'));
    ok(n + 'no drive minutes, rule chips or reopening countdown lines', !/class="fchipline"|\b(?:min drive|minutes away|drive minutes|Last day open)\b|class="fdates">Opens\b/i.test(withoutQuotedRules(html)));
    ok(n + 'title follows the field template and 70-character fallback', (html.match(/<title>/g) || []).length === 1 && html.includes('<title>' + esc(title) + '</title>'));
    ok(n + 'description follows the field template and 160-character fallback', JSON.stringify(metaContent(html, 'name', 'description')) === JSON.stringify([description]));
    ok(n + 'canonical and og:url are absolute and end in a slash', JSON.stringify(linkHrefs(html, 'canonical')) === JSON.stringify([url]) && JSON.stringify(metaContent(html, 'property', 'og:url')) === JSON.stringify([url]) && url.endsWith('/'));
    ok(n + 'og:title, description and image match the hubs', metaContent(html, 'property', 'og:title')[0] === title && metaContent(html, 'property', 'og:description')[0] === description && metaContent(html, 'property', 'og:image')[0] === metaContent(read('fishing/index.html'), 'property', 'og:image')[0]);
    let ld = [];
    try { ld = ldBlocks(html).map(block => JSON.parse(block)); } catch (err) { ok(n + 'JSON-LD parses', false, err.message); }
    const crumbs = ld[0] && ld[0].itemListElement;
    ok(n + 'only BreadcrumbList structured data, Home > Fishing > Every water > water', ld.length === 1 && ld[0]['@context'] === 'https://schema.org' && ld[0]['@type'] === 'BreadcrumbList' && !!crumbs && JSON.stringify(crumbs.map(c => [c.position, c.name, c.item])) === JSON.stringify([[1, 'Home', SITE + '/'], [2, 'Fishing', SITE + '/fishing/'], [3, 'Every water', SITE + '/fishing/waters/'], [4, e.name, url]]));
    ok(n + 'header, footer and disclaimer use the shared template', html.includes('<header class="bar">') && /<a class="brand" href="(?:\.\.\/){3}"><img/.test(html) && html.includes('<footer>') && html.includes(esc(C.DISCLAIMER)) && html.includes('<p>Sources last checked ' + refreshHuman + '.</p>'));
    ok(n + 'every tag is closed and there are no placeholders', balanced(html) === '' && !/\{[A-Za-z_][A-Za-z0-9_]*\}/.test(html), balanced(html));
    const sourceLines = [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/g)].filter(m => /^Source:/.test(plain(m[1])));
    if (p.kind === 'notice') {
      ok(n + 'notice lead has no page number and page has no guidebook-PDF link', !/\bpage \d+\b/i.test(lead) && !html.includes(esc(R._edition.pdf)));
      ok(n + 'notice has one Source per kept change and no guidebook Source', sourceLines.length === changes.length);
    } else {
      ok(n + 'the guidebook Source links to the field page', sourceLines.some(m => m[1].includes('href="' + esc(R._edition.pdf + '#page=' + p.page) + '"')) && sourceLines.length === changes.length + 1);
    }
    ok(n + 'each kept change has its dated Source and escaped verbatim rules', changes.every(a => sourceLines.some(m => plain(m[1]) === `Source: Utah DWR emergency change, in force ${longDate(a.from)} through ${longDate(a.last_day)}` && m[1].includes('href="' + esc(a.url) + '"')) && a.rules.every(rule => html.includes(esc(rule.text)))));
    ok(n + 'no ended change is cited', R.amendments.filter(a => fishing.amendState(a).k === 'ended').every(a => !sourceLines.some(m => m[1].includes('href="' + esc(a.url) + '"'))));
    const deep = [...html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>Open this water in Ranger Hawk<\/a>/g)].map(m => new URL(unesc(m[1]), url));
    ok(n + 'Open this water links to its known app id after the Sources', deep.length === 1 && deep[0].origin === SITE && deep[0].pathname === '/' && deep[0].searchParams.get('water') === p.id && html.lastIndexOf('Source:') < html.lastIndexOf('Open this water in Ranger Hawk'));
  }
}

/* ------------------------------------------------------ every-water A-Z index */
{
  const html = read('fishing/waters/index.html'), items = [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map(m => m[1]);
  const targetPath = w => '/fishing/waters/' + (w.kind === 'pointer' ? w.see.water : w.id) + '/';
  /* A community member that is also a guidebook water (Burraston Ponds) is listed once: its water entry is its line. */
  const indexItems = R.waters.map(w => ({ entry: w, path: w.kind === 'notice' && !keptChanges(w.id).length ? null : targetPath(w) }))
    .concat(R.community.members.filter(m => !TWIN_IDS.has(m.id)).map(m => ({ entry: m, path: '/fishing/community/' + m.id + '/' })));
  /* A line reads "<name> — <county text>", and a pointer's adds "— see <target>[, <stretch>]". */
  const lineOf = item => { const parts = plain(item).split(' — '); return { name: parts[0], where: parts[1], rest: parts.slice(2).join(' — ') }; };
  ok('water index: every entry and community member is named with its county text and expected link, and only a pointer says more', indexItems.every(({ entry, path: href }) => items.some(item => {
    const l = lineOf(item);
    return l.name === entry.name && l.where === countyLine(countyNames(entry)) && (entry.kind === 'pointer' || l.rest === '') && (href ? item.includes('href="' + href + '"') : !/<a\b/.test(item));
  })));
  ok('water index: a pointer has no page; its line says "see <target>" and the stretch UDWR names, and links to the target', R.waters.filter(w => w.kind === 'pointer').every(w => {
    const target = R.waters.find(x => x.id === w.see.water);
    const stretches = target.reaches.filter(r => (w.see.reaches || []).includes(r.key) && r.where).map(r => r.where);
    const says = 'see ' + target.name + (stretches.length ? ', ' + stretches.join('; ') : '');
    return !exists('fishing/waters/' + w.id + '/index.html') && items.some(item => {
      const l = lineOf(item);
      return l.name === w.name && l.where === countyLine(countyNames(w)) && l.rest === says && item.includes('href="' + targetPath(w) + '"');
    });
  }));
  const burraston = 'burraston-ponds-juab', twin = R.waters.find(w => w.id === burraston);
  ok('water index: Burraston Ponds has exactly one page, at its water path', exists('fishing/waters/' + burraston + '/index.html') && !exists('fishing/community/' + burraston + '/index.html') && FISH_PAGES.filter(p => p.entry.id === burraston).length === 1);
  ok('water index: Burraston Ponds is listed once, as the water entry, linking to that page', items.filter(item => lineOf(item).name === twin.name).length === 1 && items.some(item => lineOf(item).name === twin.name && item.includes('href="/fishing/waters/' + burraston + '/"')));
  ok('water index: its title and description are the content words', html.includes('<title>' + esc(C.FISHING.waterIndex.title) + '</title>') && JSON.stringify(metaContent(html, 'name', 'description')) === JSON.stringify([C.FISHING.waterIndex.description]));
  const indexDesc = metaContent(html, 'name', 'description');
  ok('water index: its meta description is 160 characters or fewer, so a search snippet shows it whole', indexDesc.length === 1 && indexDesc[0].length <= 160, indexDesc[0] && indexDesc[0].length);
  const letters = [...html.matchAll(/<h2[^>]*>([A-Z])<\/h2>/g)].map(m => m[1]);
  const expectedLetters = [...new Set(indexItems.map(p => p.entry.name[0].toUpperCase()))].sort();
  ok('water index: alphabetical letter headings', JSON.stringify(letters) === JSON.stringify(expectedLetters));
  const listBody = (html.match(/<main>([\s\S]*?)<\/main>/) || [])[1] || '';
  const names = [...listBody.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map(m => plain(m[1]).split(' — ')[0]);
  const expectedNames = indexItems.map(p => p.entry.name).sort((a, b) => a.localeCompare(b, 'en-US'));
  ok('water index: every name occurs A to Z', JSON.stringify(names) === JSON.stringify(expectedNames));
  ok('water index: hub links Every water, A to Z', read('fishing/index.html').includes('Every water, A to Z') && read('fishing/index.html').includes('href="/fishing/waters/"'));
  ok('water index: one h1, shared disclaimer, no buttons or external scripts', (html.match(/<h1>/g) || []).length === 1 && html.includes(esc(C.DISCLAIMER)) && !/<button\b|<script[^>]*\bsrc=/i.test(html));
}

/* ----------------------------------- the packet's Oct. 9 notice-only example */
{
  try {
    const onOct9 = B.loadFishing('2026-10-09'), output = B.build({ date: '2026-10-09' });
    for (const [id, example] of [['red-creek-reservoir-duchesne', true], ['crouse-reservoir-uintah', true], ['vernon-reservoir-tooele', false]]) {
      const selected = keptChanges(id, onOct9).length > 0;
      if (selected !== example) console.log('  packet notice fact differs from data: ' + id + ' page=' + selected + ' on 2026-10-09 (packet ' + example + ')');
      ok('Oct. 9 notice example: ' + id + ' follows actual fAmendState data', output.fishing.pages.some(p => p.id === id) === selected && exists('fishing/waters/' + id + '/index.html') === selected);
    }
  } catch (err) { ok('Oct. 9 notice example build succeeds', false, err.message); }
  finally { B.build({ date: BUILD_DATE }); }
  ok('notice example restores every current-date build byte', Object.keys(built).every(f => fs.readFileSync(path.join(ROOT, f)).equals(built[f])));
}

/* ------------------- a build on either side of the edition year: the year-end banner */
{
  /* On 1 January the pages must not break the night's refresh: the banner names the date the new
     guidebook governs from instead of saying "now", and a page built before the edition year says
     when the rules take effect instead of quoting the phone's date. Both sweeps run on every fishing
     page of each build. The two dates move with the edition: 2027-01-02 and 2025-12-31 for 2026. */
  const year = R._edition.year;
  try {
    for (const [date, says] of [
      [(year + 1) + '-01-02', `The ${year + 1} guidebook governs from January 1, ${year + 1}.`],
      [(year - 1) + '-12-31', `They take effect January 1, ${year}. This page was built before then; do not rely on them yet.`],
    ]) {
      const output = B.build({ date }), index = 'fishing/waters/index.html';
      const files = [index].concat(output.fishing.pages.map(p => fileOf(p.path)));
      const words = [], clock = [], banner = [], rows = [], phone = [];
      for (const f of files) {
        const html = read(f), hits = wordingHits(withoutQuotedRules(html)), told = temporalHits(html);
        if (hits.length) words.push(f + ': ' + hits.map(m => m[1]).join(', '));
        if (told.length) clock.push(f + ': ' + told.join(', '));
        if (f === index) continue;
        if (!html.includes(esc(says))) banner.push(f);
        if (/governs now|phone's date/.test(html)) phone.push(f);
        const table = [...html.matchAll(/<table class="flim(?: chg)?">([\s\S]*?)<\/table>/g)].map(m => m[1]).join('');
        const tr = [...table.matchAll(/<tr><td>([\s\S]*?)<\/td><td>/g)].map(m => m[1]);
        if (tr.length !== APP_ROWS.length || DROPPED_ROWS.some(l => tr.some(r => r.startsWith(esc(l.name))))) rows.push(f + ' (' + tr.length + ' rows)');
      }
      console.log('  year boundary: ' + date + ' builds ' + (files.length - 1) + ' water pages and the index; the banner reads "' + says + '"');
      ok(date + ': the build is for that Utah date and writes the index and water pages', output.date === date && files.length > 100 && files.every(f => exists(f)));
      ok(date + ': every fishing page passes the wording sweep outside UDWR\'s text', words.length === 0, words.slice(0, 3).join('; '));
      ok(date + ': every fishing page passes the clock sweep (no now, today, days left, tomorrow) outside UDWR\'s text', clock.length === 0, clock.slice(0, 3).join('; '));
      ok(date + ': every water page names the date from the fields: "' + says + '"', banner.length === 0, banner.slice(0, 3).join(', '));
      ok(date + ': no page says the new guidebook governs "now" or quotes the phone\'s date', phone.length === 0, phone.slice(0, 3).join(', '));
      ok(date + ': every water page shows the app\'s ' + APP_ROWS.length + ' statewide rows and neither the kokanee nor the community row', rows.length === 0, rows.slice(0, 3).join(', '));
    }
  } catch (err) { ok('year boundary builds succeed', false, err.message); }
  finally { B.build({ date: BUILD_DATE }); }
  ok('year boundary builds restore every current-date build byte', Object.keys(built).every(f => fs.readFileSync(path.join(ROOT, f)).equals(built[f])));
}

/* ------------------------------------------------- every page: head and body */
for (const p of ALL_PAGES) {
  const n = p.key + ': ';
  ok(n + 'the file exists', exists(p.file));
  if (!exists(p.file)) continue;
  const html = read(p.file);
  ok(n + 'exactly one <title>, equal to the content', (html.match(/<title>/g) || []).length === 1 && html.includes('<title>' + esc(p.title) + '</title>'));
  const desc = metaContent(html, 'name', 'description');
  ok(n + 'exactly one meta description, equal to the content', desc.length === 1 && desc[0] === p.desc, short(desc.join('|')));
  ok(n + 'meta description is 160 characters or fewer', desc.length === 1 && desc[0].length <= 160, desc[0] && desc[0].length);
  const canon = linkHrefs(html, 'canonical');
  ok(n + 'one canonical, equal to the page address, absolute with a trailing slash', canon.length === 1 && canon[0] === p.url && canon[0].endsWith('/'), canon.join('|'));
  const ogUrl = metaContent(html, 'property', 'og:url');
  ok(n + 'og:url equals the canonical', ogUrl.length === 1 && ogUrl[0] === canon[0], ogUrl.join('|'));
  ok(n + 'og:title and og:description equal the page title and description', metaContent(html, 'property', 'og:title')[0] === p.title && metaContent(html, 'property', 'og:description')[0] === p.desc);
  ok(n + 'og:type website, og:site_name, og:locale en_US, twitter:card summary_large_image',
    metaContent(html, 'property', 'og:type')[0] === 'website' && metaContent(html, 'property', 'og:site_name')[0] === C.NAME &&
    metaContent(html, 'property', 'og:locale')[0] === 'en_US' && metaContent(html, 'name', 'twitter:card')[0] === 'summary_large_image');
  const img = metaContent(html, 'property', 'og:image')[0] || '';
  ok(n + 'og:image is an absolute https://rangerhawk.com/icons/ file that exists', img.startsWith(SITE + '/icons/') && exists(fileForUrl(img)), img);
  const dim = exists(fileForUrl(img)) ? pngSize(fileForUrl(img)) : null;
  ok(n + 'og:image:width and height match the picture (1200x630)', !!dim && dim.w === 1200 && dim.h === 630 &&
    metaContent(html, 'property', 'og:image:width')[0] === String(dim.w) && metaContent(html, 'property', 'og:image:height')[0] === String(dim.h), JSON.stringify(dim));
  ok(n + 'og:image:alt is set', (metaContent(html, 'property', 'og:image:alt')[0] || '').startsWith('Ranger Hawk: the hawk head mark'));
  ok(n + 'charset utf-8 and the viewport tag', html.includes('<meta charset="utf-8">') && html.includes('<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'));
  ok(n + 'theme-color is the header\'s basalt', metaContent(html, 'name', 'theme-color')[0] === '#0D0F0B');
  ok(n + 'the icon links are there and the files exist', linkHrefs(html, 'icon').length >= 2 && linkHrefs(html, 'icon').every(h => exists(fileForUrl(new URL(h, new URL(p.url)).href))));
  ok(n + 'the two font preloads', /<link rel="preload" href="[^"]*fonts\/BigShouldersDisplay-700-800\.woff2" as="font" type="font\/woff2" crossorigin>/.test(html) && /<link rel="preload" href="[^"]*fonts\/HankenGrotesk-400-700\.woff2" as="font" type="font\/woff2" crossorigin>/.test(html));
  const blocks = ldBlocks(html);
  let parsed = [];
  try { parsed = blocks.map(b => JSON.parse(b)); } catch (e) { ok(n + 'every JSON-LD block parses', false, e.message); }
  ok(n + 'has JSON-LD and every block has @context https://schema.org', parsed.length > 0 && parsed.length === blocks.length && parsed.every(j => j['@context'] === 'https://schema.org'));
  ok(n + 'JSON-LD claims no rating, review or social profile', !/aggregateRating|"review"|"sameAs"/.test(blocks.join('\n')));
  ok(n + 'no unfilled {placeholder}', !/\{[A-Za-z_][A-Za-z0-9_]*\}/.test(html));
  ok(n + 'every tag is closed', balanced(html) === '', balanced(html));
  ok(n + 'no "noindex"', !/noindex/.test(html));

  if (p.key === 'home') continue;
  /* ---- the static pages */
  const d = p.d;
  ok(n + 'no <script src=, no counter pixel, no service worker', !/<script[^>]*\bsrc=/.test(html) && !/goatcounter\.com\/count|new Image|gc\.zgo\.at/i.test(html) && !/serviceWorker/.test(html));
  ok(n + 'only JSON-LD scripts', (html.match(/<script\b[^>]*>/g) || []).every(t => t === '<script type="application/ld+json">'));
  ok(n + 'styles.css then page.css, relative', html.indexOf('<link rel="stylesheet" href="../styles.css">\n<link rel="stylesheet" href="../page.css">') > 0);
  ok(n + 'one h1, and the charcoal header with the wordmark linking home', (html.match(/<h1>/g) || []).length === 1 &&
    html.includes('<header class="bar">') && html.includes('<a class="brand" href="../"><img src="../icons/rangerhawk-wordmark.svg" alt="Ranger Hawk" width="154" height="24"></a>'));
  ok(n + 'footer: the disclaimer, the four page links, the sources-checked date', html.includes('<footer>') && html.includes(esc(C.DISCLAIMER)) &&
    ['hunting/', 'fishing/', 'privacy/', 'how-ranger-hawk-makes-money/'].every(h => html.includes('<a href="../' + h + '"')) &&
    html.includes('<p>Sources last checked ' + refreshHuman + '.</p>'), refreshHuman);
  const crumbs = parsed.find(j => j['@type'] === 'BreadcrumbList');
  ok(n + 'BreadcrumbList: Home then this page', !!crumbs && crumbs.itemListElement.length === 2 && crumbs.itemListElement[0].item === SITE + '/' &&
    crumbs.itemListElement[0].name === 'Home' && crumbs.itemListElement[1].item === p.url);

  if (d.kind === 'article') {
    const c = d.c;
    ok(n + 'h1 and lead are the content words', html.includes('<h1>' + esc(fill(c.h1)) + '</h1>') && html.includes('<p class="lead">' + esc(fill(c.lead)) + '</p>'));
    ok(n + 'every section heading and paragraph is the content words', (c.sections || []).every(s => html.includes('<h2>' + esc(fill(s.h2)) + '</h2>') && s.p.every(t => html.includes('<p>' + esc(fill(t)) + '</p>'))));
    const want = (c.faq || []).map(f => ({ q: fill(f.q), a: fill(f.a) }));
    const sec = html.match(/<section class="faq">\n<h2>Questions<\/h2>\n([\s\S]*?)\n<\/section>/);
    ok(n + 'a visible Questions section (when there are questions)', want.length ? !!sec : !sec);
    const visible = sec ? [...sec[1].matchAll(/<h3>([\s\S]*?)<\/h3>\n<p>([\s\S]*?)<\/p>/g)].map(m => ({ q: unesc(m[1]), a: unesc(m[2]) })) : [];
    ok(n + 'the visible questions are the content questions', JSON.stringify(visible) === JSON.stringify(want));
    const faq = parsed.find(j => j['@type'] === 'FAQPage');
    const ldFaq = faq ? faq.mainEntity.map(e => ({ q: e.name, a: e.acceptedAnswer.text })) : [];
    ok(n + 'FAQPage text equals the visible questions, word for word', JSON.stringify(ldFaq) === JSON.stringify(visible) && (want.length > 0) === !!faq, short(JSON.stringify(ldFaq)));
    ok(n + 'a Sources list with plain links and rel="noopener"', C.SOURCES.every(s => html.includes('<li><a href="' + esc(s.url) + '" rel="noopener">' + esc(s.label) + '</a></li>')));
    ok(n + 'the Open Ranger Hawk button links to the app', html.includes('<a class="btn" href="../">Open Ranger Hawk</a>'));
    ok(n + 'Questions, then Sources, then the button, in that order', (!want.length || html.indexOf('<h2>Questions</h2>') < html.indexOf('<h2>Sources</h2>')) && html.indexOf('<h2>Sources</h2>') < html.indexOf('class="btn"'));
  } else {
    ok(n + 'h1 is "' + d.h1 + '"', html.includes('<h1>' + esc(d.h1) + '</h1>\n'));
    ok(n + 'the body is exactly what the in-app screen draws (site.js)', html.split(d.body).length === 2);
    ok(n + 'the screen sits after the h1, inside the page column' + (d.key === 'directory' ? ', then the list of category pages' : ''),
      html.indexOf('<h1>' + esc(d.h1) + '</h1>\n' + d.body + '\n' + (d.key === 'directory' && DIR_PAGES.length ? DIR_CATLIST + '\n' : '') + '</div>') > 0);
    ok(n + 'no FAQPage on this page', !parsed.some(j => j['@type'] === 'FAQPage'));
  }
}

/* ------------------------------------------------------ the home page itself */
{
  const idx = read('index.html');
  ok('index.html: seo markers appear once each, in <head>', (idx.match(/<!-- seo:start -->/g) || []).length === 1 && (idx.match(/<!-- seo:end -->/g) || []).length === 1 &&
    idx.indexOf('<!-- seo:start -->') < idx.indexOf('<!-- seo:end -->') && idx.indexOf('<!-- seo:end -->') < idx.indexOf('</head>'));
  ok('index.html: shell markers appear once each, inside #view', idx.includes('<div class="wrap" id="view"><!-- shell:start -->') && idx.includes('<!-- shell:end --></div></main>'));
  const shell = (idx.match(/<!-- shell:start -->([\s\S]*?)<!-- shell:end -->/) || [])[1] || '';
  ok('index.html: the shell block has the lead, the four links and the disclaimer', shell.includes(esc(C.HOME.lead)) && shell.includes(esc(C.DISCLAIMER)) &&
    ['hunting/', 'fishing/', 'privacy/', 'how-ranger-hawk-makes-money/'].every(h => shell.includes('<a href="' + h + '">')));
  ok('index.html: nothing hides the shell block (no hidden, display:none, noscript, or style on it)', !/hidden|display\s*:\s*none|<noscript|style=/i.test(shell));
  ok('index.html: the old <title> and description are gone', (idx.match(/<title>/g) || []).length === 1 && metaContent(idx, 'name', 'description').length === 1);
  ok('index.html: the existing tags stay outside the markers', ['<meta name="theme-color" content="#0D0F0B">', '<meta name="apple-mobile-web-app-capable" content="yes">', '<link rel="manifest" href="manifest.webmanifest">',
    '<link rel="icon" type="image/png" sizes="32x32" href="icons/favicon-32.png">', '<link rel="apple-touch-icon" href="icons/icon-180.png">', '<link rel="stylesheet" href="styles.css">']
    .every(t => idx.indexOf(t) > idx.indexOf('<!-- seo:end -->')));
  const srcs = [...idx.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
  ok('index.html: state.js is the first <script src>, app.js after it', srcs[0] === 'state.js' && srcs.indexOf('app.js') > 0, srcs.join(','));
  ok('index.html: go.js and site.js stay adjacent', idx.includes('<script src="go.js"></script>\n<script src="site.js"></script>'));
  ok('index.html: the only other script is JSON-LD, in <head>', (idx.match(/<script\b[^>]*>/g) || []).filter(t => !/\bsrc=/.test(t)).every(t => t === '<script type="application/ld+json">') &&
    ldBlocks(idx).length === 1 && idx.indexOf('<script type="application/ld+json">') < idx.indexOf('</head>'));
  const g = JSON.parse(ldBlocks(idx)[0])['@graph'] || [];
  const by = t => g.find(x => x['@type'] === t) || {};
  ok('index.html: Organization, WebSite and WebApplication', ['Organization', 'WebSite', 'WebApplication'].every(t => g.some(x => x['@type'] === t)) && g.length === 3);
  ok('index.html: the @ids are #org, #website, #app and the publisher points at #org', by('Organization')['@id'] === SITE + '/#org' && by('WebSite')['@id'] === SITE + '/#website' &&
    by('WebApplication')['@id'] === SITE + '/#app' && by('WebSite').publisher['@id'] === SITE + '/#org' && by('WebApplication').publisher['@id'] === SITE + '/#org');
  const wa = by('WebApplication');
  ok('index.html: WebApplication is free, Utah, en-US, with the category and system from content.js', wa.offers.price === '0' && wa.offers.priceCurrency === 'USD' && wa.isAccessibleForFree === true &&
    wa.spatialCoverage['@type'] === 'State' && wa.spatialCoverage.name === 'Utah' && !('areaServed' in wa) && wa.inLanguage === 'en-US' && wa.applicationCategory === C.APP.applicationCategory &&
    wa.operatingSystem === C.APP.operatingSystem && wa.image === SITE + '/icons/og-image.png');
  ok('index.html: Organization logo is icon-512 and exists', by('Organization').logo === SITE + '/icons/icon-512.png' && exists('icons/icon-512.png'));
  const app = fs.readFileSync(path.join(DOCS, 'app.js'), 'utf8');
  ok('app.js: the first draw replaces #view wholesale, so the shell block goes', /function render\(\) \{[\s\S]*?\$\('view'\)\.innerHTML = v\(\);/.test(app));
}

/* ------------------------------------------------- the 404 (served at any path) */
{
  const h = read('404.html');
  const n = '404: ';
  ok(n + 'noindex, one title, a description, no canonical', h.includes('<meta name="robots" content="noindex">') && (h.match(/<title>/g) || []).length === 1 &&
    metaContent(h, 'name', 'description').length === 1 && linkHrefs(h, 'canonical').length === 0);
  ok(n + 'the content words', h.includes('<h1>' + esc(C.NOT_FOUND.h1) + '</h1>') && h.includes(esc(C.NOT_FOUND.lead)) && h.includes('<title>' + esc(C.NOT_FOUND.title) + '</title>'));
  ok(n + 'links to the home page, /hunting/ and /fishing/', ['<a href="/">', '<a href="/hunting/">', '<a href="/fishing/">'].every(t => h.includes(t)));
  const urls = [...h.matchAll(/(?:href|src)="([^"]+)"/g)].map(m => m[1]).filter(u => !/^(https?:|mailto:|#)/.test(u));
  ok(n + 'every internal URL is root-absolute', urls.length > 5 && urls.every(u => u.startsWith('/')), urls.filter(u => !u.startsWith('/')).join(','));
  ok(n + 'styles.css and page.css by absolute path, no scripts', h.includes('href="/styles.css"') && h.includes('href="/page.css"') && !/<script[^>]*\bsrc=/.test(h) && !/goatcounter\.com\/count|gc\.zgo\.at|serviceWorker/i.test(h));
  ok(n + 'every tag is closed, no {placeholder}', balanced(h) === '' && !/\{[A-Za-z_][A-Za-z0-9_]*\}/.test(h), balanced(h));
  ok(n + 'footer has the disclaimer and the sources-checked date', h.includes(esc(C.DISCLAIMER)) && h.includes('<p>Sources last checked ' + refreshHuman + '.</p>'));
}

/* ---------------------------- every internal link and file reference resolves */
{
  const pages = ['index.html', '404.html'].concat(STATIC.map(d => fileOf(d.c.path)), DETAIL_FILES, DIR_FILES, SPECIES_FILES, REC_FILES);
  const knownIds = new Set(R.waters.map(w => w.id).concat(R.community.members.map(m => 'community:' + m.id)));
  const bad = [];
  for (const f of pages) {
    const base = f === 'index.html' ? SITE + '/' : f === '404.html' ? SITE + '/404.html' : SITE + '/' + f.replace(/index\.html$/, '');
    for (const m of read(f).matchAll(/(?:href|src)="([^"]+)"/g)) {
      const u = m[1];
      if (/^(mailto:|tel:|data:|#|javascript:)/.test(u)) continue;
      const abs = new URL(u, base);
      if (abs.origin !== SITE) continue;
      if (abs.searchParams.has('water') && (abs.pathname !== '/' || !knownIds.has(abs.searchParams.get('water')))) bad.push(f + ' -> unknown app water ' + u);
      if (!exists(fileForUrl(abs.href))) bad.push(f + ' -> ' + u);
    }
  }
  ok('every same-site href and src in the built pages points at a file in docs/', bad.length === 0, bad.join('; '));
  ok('page.css exists and the wordmark and fonts the pages preload exist', exists('page.css') && exists('icons/rangerhawk-wordmark.svg') && exists('fonts/BigShouldersDisplay-700-800.woff2') && exists('fonts/HankenGrotesk-400-700.woff2'));
}

/* --------------------------------------------------------------- sitemap.xml */
{
  const x = read('sitemap.xml');
  const rows = [...x.matchAll(/<url><loc>([^<]+)<\/loc>(<lastmod>([^<]+)<\/lastmod>)?<\/url>/g)].map(m => ({ loc: m[1], lastmod: m[3] || null }));
  const want = ['/'].concat(STATIC.map(d => d.c.path), INDEXES.map(i => i.path), generated.pages.map(p => p.path), unitGenerated.pages.map(p => p.path), SPECIES_PAGES.map(p => p.path), DIR_PAGES.map(p => p.path), [REC.path]).map(p => SITE + p);
  ok('sitemap: lists exactly the built pages, home first', JSON.stringify(rows.map(r => r.loc)) === JSON.stringify(want), rows.map(r => r.loc).join(' '));
  ok('sitemap: a valid urlset', x.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">') && x.trimEnd().endsWith('</urlset>') && (x.match(/<url>/g) || []).length === rows.length);
  ok('sitemap: every address carries a last-changed date, a real YYYY-MM-DD no later than the build date',
    rows.length > 0 && rows.every(r => /^\d{4}-\d{2}-\d{2}$/.test(r.lastmod || '') && !isNaN(Date.parse(r.lastmod)) && r.lastmod <= BUILD_DATE), rows.filter(r => !r.lastmod || r.lastmod > BUILD_DATE).map(r => r.loc + ' ' + r.lastmod).slice(0, 5).join(' '));
  ok('sitemap: every address maps to a file in docs/', rows.every(r => exists(fileForUrl(r.loc))));
  ok('sitemap: the 404 is not listed', !x.includes('404'));
}

/* ------------------------------------------------------------------ llms.txt */
{
  const t = read('llms.txt');
  ok('llms.txt: "# Ranger Hawk", then "> " + the one-line description', t.startsWith('# ' + C.NAME + '\n\n> ' + C.ONE_LINE + '\n\n'));
  ok('llms.txt: the detail paragraphs, then the disclaimer', C.LLMS.details.every(d => t.includes(fill(d))) && t.indexOf(C.LLMS.details[0]) < t.indexOf(C.DISCLAIMER) && t.indexOf(C.DISCLAIMER) < t.indexOf('## Pages'));
  const heads = [...t.matchAll(/^## (.+)$/gm)].map(m => m[1]);
  ok('llms.txt: sections are Pages, Sources, Optional', JSON.stringify(heads) === JSON.stringify(['Pages', 'Sources', 'Optional']), heads.join(','));
  const pagesSec = (t.match(/## Pages\n\n([\s\S]*?)\n\n## Sources/) || [])[1] || '';
  const pageLines = pagesSec.split('\n');
  ok('llms.txt: each page is "- [label](absolute url): its description"', pageLines.length === STATIC.length + INDEXES.length + SPECIES_PAGES.length + DIR_PAGES.length + 1 && STATIC.every((d, i) => {
    const m = pageLines[i].match(/^- \[([^\]]+)\]\((https:\/\/[^)]+)\): (.+)$/);
    return !!m && m[2] === SITE + d.c.path && m[3] === DESC({ c: d.c });
  }), pagesSec);
  ok('llms.txt: the index is the only additional fishing page under Pages', pageLines.filter(line => line.includes(SITE + '/fishing/waters/')).length === 1 && pageLines.some(line => line.includes('- [Every water, A to Z](' + SITE + '/fishing/waters/): ')) && !/\/fishing\/(?:waters|community)\/[a-z0-9-]+\//.test(pagesSec));
  ok('llms.txt: the index line carries the index description', pageLines.includes('- [' + C.FISHING.waterIndex.label + '](' + SITE + C.FISHING.waterIndex.path + '): ' + C.FISHING.waterIndex.description));
  ok('llms.txt: exactly one additional hunting line, the unit index with its field-built description',
    pageLines.includes('- [' + C.HUNTING.unitIndex.label + '](' + SITE + C.HUNTING.unitIndex.path + '): ' + fill(C.HUNTING.unitIndex.description)) &&
    pageLines.filter(line => line.includes(SITE + '/hunting/units/')).length === 1 && !/\/hunting\/units\/[a-z0-9-]+\//.test(pagesSec));
  const indexLine = pageLines.find(line => line.startsWith('- [' + C.FISHING.waterIndex.label + '](')) || '', indexLineText = indexLine.slice(indexLine.indexOf('): ') + 3);
  ok('llms.txt: the description on the index line is 160 characters or fewer', indexLine !== '' && indexLineText.length <= 160, indexLineText.length);
  ok('llms.txt: after the two A-to-Z lists, one line per species list, then one per directory category page, then the records page, "- [h1](absolute url): its description", in page order',
    JSON.stringify(pageLines.slice(STATIC.length + INDEXES.length)) === JSON.stringify(SPECIES_PAGES.map(p => '- [' + p.w.h1 + '](' + SITE + p.path + '): ' + speciesFill(SI.description, p)).concat(DIR_PAGES.map(p => '- [' + p.w.h1 + '](' + SITE + p.path + '): ' + p.w.description), ['- [' + REC.label + '](' + SITE + REC.path + '): ' + REC.description])), pagesSec);
  ok('llms.txt: Sources lists every source', C.SOURCES.every(s => t.includes('- [' + s.label + '](' + s.url + ')')));
  ok('llms.txt: Optional has the calendar feed', t.includes('## Optional\n\n- [Calendar feed (hunt.ics)](' + SITE + '/hunt.ics): every Utah hunting deadline as a calendar feed\n'));
  const links = [...t.matchAll(/\]\((https?:\/\/[^)]+)\)/g)].map(m => m[1]).filter(u => u.startsWith(SITE));
  ok('llms.txt: every rangerhawk.com link maps to a file in docs/', links.length >= 5 && links.every(u => exists(fileForUrl(u))), links.filter(u => !exists(fileForUrl(u))).join(' '));
  ok('llms.txt: no raw data files linked, no {placeholder}', !/data\/ut|\.json|\.pmtiles/.test(t) && !/\{[A-Za-z_][A-Za-z0-9_]*\}/.test(t));
}

/* ------------------------------------- what the pages say an unread notice does */
{
  const fish = read('fishing/index.html').replace(/<[^>]+>/g, ' '), t = read('llms.txt');
  ok('fishing page: a new emergency change is flagged and shown unread, and the rest keeps refreshing', /flagged in the job.s log and shown in the app as unread/.test(fish) && /rest of the data keeps refreshing every night/.test(fish));
  ok('llms.txt says the same', /flagged in the job.s log and shown in the app as unread/.test(t) && /rest of the data keeps refreshing every night/.test(t));
  ok('no page says a new emergency change holds the day\'s update', !/emergency change[^.;]*holds the day/.test(fish) && !/emergency change[^.;]*holds the day/.test(t) && !/Either one holds/.test(fish));
}

/* ----------------------------------------------------------------- robots.txt */
{
  ok('robots.txt: exists', exists('robots.txt'));
  const r = exists('robots.txt') ? read('robots.txt') : '';
  ok('robots.txt: names the sitemap', /^Sitemap: https:\/\/rangerhawk\.com\/sitemap\.xml$/m.test(r) && exists('sitemap.xml'));
  const groups = [];
  let cur = null, lastWasRule = true;
  for (const raw of r.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z-]+):\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === 'sitemap') { lastWasRule = true; continue; }
    if (key === 'user-agent') {
      if (lastWasRule || !cur) { cur = { agents: [], allow: [], disallow: [] }; groups.push(cur); }
      cur.agents.push(m[2]); lastWasRule = false;
    } else if (cur) {
      if (key === 'allow') cur.allow.push(m[2]); else if (key === 'disallow') cur.disallow.push(m[2]); else cur.other = true;
      lastWasRule = true;
    }
  }
  ok('robots.txt: has groups, one of them for *', groups.length >= 1 && groups.some(g => g.agents.includes('*')), groups.length + ' groups');
  ok('robots.txt: every User-agent group has "Allow: /" and "Disallow: /maps/" and no other Disallow line',
    groups.every(g => g.allow.includes('/') && g.disallow.length === 1 && g.disallow[0] === '/maps/'),
    JSON.stringify(groups.filter(g => !(g.allow.includes('/') && g.disallow.length === 1 && g.disallow[0] === '/maps/'))));
}

/* ------------------------------------------------------------------ manifest */
{
  const raw = read('manifest.webmanifest'), m = JSON.parse(raw);
  const keys = Object.keys(m);
  ok('manifest: description is the one-line description, plus lang and categories', m.description === C.ONE_LINE && m.lang === 'en-US' && JSON.stringify(m.categories) === JSON.stringify(['sports', 'navigation', 'travel']));
  ok('manifest: no "id" (the app keeps its identity)', !('id' in m));
  ok('manifest: key order kept, lang and categories follow description', JSON.stringify(keys) === JSON.stringify(['name', 'short_name', 'description', 'lang', 'categories', 'start_url', 'scope', 'display', 'orientation', 'background_color', 'theme_color', 'icons']), keys.join(','));
  ok('manifest: start_url, scope, colours and the four icons are as they were', m.start_url === './index.html' && m.scope === './' && m.theme_color === '#0D0F0B' && m.background_color === '#121510' &&
    m.icons.length === 4 && m.icons.every(i => exists(i.src)));
}

/* ------------------------------------------ the one-line description, everywhere */
{
  const idx = read('index.html'), g = JSON.parse(ldBlocks(idx)[0])['@graph'];
  const sites = g.filter(x => x['@type'] === 'WebSite' || x['@type'] === 'WebApplication').map(x => x.description);
  const llms = read('llms.txt'), man = JSON.parse(read('manifest.webmanifest'));
  ok('ONE_LINE: under 155 characters', C.ONE_LINE.length < 155, C.ONE_LINE.length);
  ok('ONE_LINE: identical in the meta description, og:description, WebSite, WebApplication, the manifest and llms.txt',
    metaContent(idx, 'name', 'description')[0] === C.ONE_LINE && metaContent(idx, 'property', 'og:description')[0] === C.ONE_LINE &&
    sites.length === 2 && sites.every(s => s === C.ONE_LINE) && man.description === C.ONE_LINE && llms.split('\n')[2] === '> ' + C.ONE_LINE);
}

/* --------------------------------------------------------------- the counts */
{
  ok('the five counts the pages use are whole numbers above zero', Object.keys(counts).length === 5 && Object.values(counts).every(n => Number.isInteger(n) && n > 0), JSON.stringify(counts));
  for (const bad of [0, -1, 1.5, NaN, undefined]) {
    let msg = '';
    try { B.checkCounts(Object.assign({}, counts, { fish_places: bad })); } catch (e) { msg = e.message; }
    ok('the build stops when a count is ' + bad, /fish_places is /.test(msg), msg);
  }
  let fine = true;
  try { B.checkCounts(counts); } catch (e) { fine = false; }
  ok('the build goes ahead on the data counts', fine);
  /* DIRECTORY.categoryLead alone also takes {listings} and {noun}, filled per category page (build_pages.js). */
  const leadless = Object.assign({}, C, C.DIRECTORY ? { DIRECTORY: Object.assign({}, C.DIRECTORY, { categoryLead: '' }) } : {},
    SI ? { HUNTING: Object.assign({}, C.HUNTING, { speciesIndex: Object.assign({}, SI, { lead: '', description: '' }) }) } : {},
    { FISHING: Object.assign({}, C.FISHING, { records: Object.assign({}, REC, { lead: '', source: '' }) }) });
  ok('content.js uses only placeholders with a count or the configured hunt year', [...JSON.stringify(leadless).matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].every(m => m[1] in counts || m[1] === 'hunt_year'));
  ok('the records lead uses only {records}, and its source line only {read}', JSON.stringify([...REC.lead.matchAll(/\{(\w+)\}/g)].map(m => m[1])) === '["records"]' && JSON.stringify([...REC.source.matchAll(/\{(\w+)\}/g)].map(m => m[1])) === '["read"]');
  ok('the species lead and description use only {units}, {noun} and the fields above', !SI || [...(SI.lead + SI.description).matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)]
    .every(m => ['units', 'noun', 'hunt_year'].includes(m[1]) || m[1] in counts));
  ok('the directory category lead uses only {listings}, {noun} and the fields above', !C.DIRECTORY || [...C.DIRECTORY.categoryLead.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)]
    .every(m => ['listings', 'noun', 'hunt_year'].includes(m[1]) || m[1] in counts));
}

/* ------------------------------------- the disclaimer is the money screen's sentence */
{
  const siteSrc = fs.readFileSync(path.join(DOCS, 'site.js'), 'utf8');
  ok('DISCLAIMER occurs verbatim in docs/site.js', siteSrc.includes(C.DISCLAIMER));
  ok('DISCLAIMER occurs verbatim in vMoney() output', site.money.includes(C.DISCLAIMER));
  ok('every built page carries the DISCLAIMER verbatim (as HTML text)', ['index.html', '404.html'].concat(STATIC.map(d => fileOf(d.c.path)), DETAIL_FILES, DIR_FILES, SPECIES_FILES, REC_FILES).every(f => read(f).includes(esc(C.DISCLAIMER))));
}

/* ------------------------------------------------------------- wording sweep */
{
  const NEGATION = 'not part of, or endorsed by';   // the disclaimer; the FAQ answers say it without the comma and are allowed the same way
  /* DWR's own sentence on its Trial Hunting Program (a note in directory.json) says "licensed", as UDWR's rules
     may. Only that sentence, word for word in its quotes and followed by its link, is set aside; the note's own
     lead-in and every other note are swept. A new agency sentence with one of these words is added here by hand. */
  const NOTE_QUOTES = [['This program allows anyone 12 years of age or older to try hunting for a few years \u2014 while accompanied by a licensed hunter over the age of 21 \u2014 before taking a Hunter Education course.', 'https://wildlife.utah.gov/trialhunting']]
    .map(([s, u]) => `\u201c${esc(s)}\u201d <a href="${esc(u)}"`);
  const withoutNoteQuotes = html => NOTE_QUOTES.reduce((h, q) => h.split(q).join('[agency sentence] <a href=""'), html);
  const sources = [];
  const walk = (v, p) => { if (typeof v === 'string') sources.push(['content.js ' + p, v]); else if (Array.isArray(v)) v.forEach((x, i) => walk(x, p + '[' + i + ']')); else if (v && typeof v === 'object') Object.keys(v).forEach(k => walk(v[k], p + '.' + k)); };
  walk(C, '');
  ['index.html', '404.html', 'sitemap.xml', 'llms.txt', 'manifest.webmanifest'].concat(STATIC.map(d => fileOf(d.c.path))).forEach(f => sources.push([f, f === 'directory/index.html' ? withoutNoteQuotes(read(f)) : read(f)]));
  FISH_FILES.forEach(f => sources.push([f, withoutQuotedRules(read(f))]));
  UNIT_FILES.forEach(f => sources.push([f, withoutUnitQuotes(read(f))]));
  DIR_FILES.concat(SPECIES_FILES).forEach(f => sources.push([f, withoutNoteQuotes(read(f))]));
  for (const q of NOTE_QUOTES) {
  REC_FILES.forEach(f => sources.push([f, read(f)]));
    const said = q.replace(/ <a href=.*$/, '');
    ok('directory note exception: the agency\'s sentence is on the hunter education page and passes only with its link', read('directory/hunter-education/index.html').includes(q) &&
      wordingHits(withoutNoteQuotes(q)).length === 0 && wordingHits(withoutNoteQuotes('<p>' + said + '</p>')).length > 0);
    ok('directory note exception: the same word in a listing, a title, a lead-in, or added to the quote still fails', ['<span class="t">A licensed guide</span>' + q, '<title>licensed</title>' + q,
      'DWR has licensed every trainer here: ' + q].every(h => wordingHits(withoutNoteQuotes(h)).length === 1) && wordingHits(withoutNoteQuotes(q.replace('\u201c', '\u201cEvery business here is licensed. '))).length === 2);
  }
  for (const { text, field, id } of RULE_FIELDS) {
    const words = [...text.matchAll(WORDS)].map(m => m[1]);
    if (!words.length) continue;
    const quoted = FISH_FILES.filter(f => withoutQuotedRules(read(f), [text]) !== read(f));
    if (quoted.length) console.log('  UDWR verbatim wording exception: ' + field + ' | rule id ' + (id || '(none)') + ' | ' + words.join(', ') + '   [' + quoted.length + ' page' + (quoted.length === 1 ? '' : 's') + ': ' + quoted.slice(0, 3).join(', ') + (quoted.length > 3 ? ', ...' : '') + ']');
  }
  const seen = new Map();
  const bad = [];
  for (const [name, text] of sources) {
    const invalid = new Set(wordingHits(text).map(m => m.index));
    for (const m of text.matchAll(WORDS)) {
      const at = m.index, allowed = !invalid.has(at);
      const ctx = text.slice(Math.max(0, at - 28), at + m[1].length + 18).replace(/\s+/g, ' ');
      const key = (allowed ? 'allowed' : 'FAIL') + ' | ' + ctx;
      if (!seen.has(key)) seen.set(key, []);
      seen.get(key).push(name);
      if (!allowed) bad.push(name + ': ..' + ctx + '..');
    }
  }
  for (const [key, files] of seen) console.log('  wording: ' + key + '   [' + files.length + ' place' + (files.length === 1 ? '' : 's') + ': ' + [...new Set(files)].slice(0, 3).join(', ') + (new Set(files).size > 3 ? ', ...' : '') + ']');
  ok('wording sweep: no "official", "verified", "licensed", "endorsed", "certified" or "guarantee" outside the disclaimer\'s own negation', bad.length === 0, bad.join('; '));
  ok('wording sweep: the negation itself is in the disclaimer', C.DISCLAIMER.includes(NEGATION));
}

/* -------------------------------------------------- static hunt-unit pages */
{
  const year = hunting.config.hunt_year, pulled = /\bpulled (\d{4}-\d{2}-\d{2})\b/.exec(hunting.HU._source)[1];
  const oddsYear = Object.keys(hunting.ODDS.years).sort().pop();
  ok('unit pages: data-selected polygons and no others', JSON.stringify(unitGenerated.pages.map(p => p.path).sort()) === JSON.stringify(UNIT_PAGES.map(p => p.path).sort()));
  ok('unit renderer: noon Denver on the explicit Utah build date', hunting.now === B.denverNoon(BUILD_DATE));
  /* The forecast link's words come from one place, docs/units.js, which the app button uses too. */
  const unitsSrc = fs.readFileSync(path.join(DOCS, 'units.js'), 'utf8'), fxWordsMatch = /const H_FX_WORDS = '([^']+)';/.exec(unitsSrc);
  const FX_WORDS = fxWordsMatch ? fxWordsMatch[1] : '';
  ok('units.js names the forecast wording once and uses it for both the app button and the static link', !!FX_WORDS && (unitsSrc.match(/\$\{H_FX_WORDS\}/g) || []).length === 2 && /data-fx="unit:\$\{u\.id\}">\$\{H_FX_WORDS\}<\/button>/.test(unitsSrc), FX_WORDS);
  let longTitles = 0, longDescriptions = 0;
  for (const p of UNIT_PAGES) {
    const f = fileOf(p.path), html = read(f), rows = UNIT_ROWS.filter(r => r.boundary_id === p.id), n = p.name + ': ';
    const species = hunting.species.filter(s => rows.some(r => r.species === s)).join(', ');
    const hunts = hunting.HT.hunts.filter(h => h.boundary_ids.includes(p.id) && h.list_type &&
      rows.some(r => r.species === h.species && r.type === h.list_type && !/^(?:General Season|Antlerless)/.test(r.type)));
    const lead = `${p.name}, a Utah big game hunt unit: ${species}. Utah DWR's boundary description for each ${year} hunt list that names this unit, with the unit's ${year} seasons and hunts as Ranger Hawk reads them from UDWR's hunt lists, the ${year} Big Game Field Regulations and the ${year} Big Game Application Guidebook, as of noon, ${longDate(BUILD_DATE)}.`;
    let title = `${p.name} hunt unit, Utah: boundary and ${year} hunts | Ranger Hawk`;
    if (title.length > 70) title = `${p.name} hunt unit: boundary and ${year} hunts | Ranger Hawk`;
    let description = `Utah DWR's ${year} boundary description for the ${p.name} hunt unit (${species}), with its seasons and hunts from UDWR's lists and guidebooks.`;
    if (description.length > 160) description = description.replace(` (${species})`, '');
    if (title.length > 70) longTitles++;
    if (description.length > 160) longDescriptions++;
    ok(n + 'one polygon-name h1 and exact field-built lead with all species', (html.match(/<h1>/g) || []).length === 1 && html.includes('<h1>' + esc(p.name) + '</h1>') && html.includes('<p class="lead">' + esc(lead) + '</p>'));
    ok(n + 'the app static sheet is unchanged immediately after the lead', html.includes(esc(lead) + '</p>\n' + hunting.render(p.id)));
    for (const r of rows) {
      ok(n + 'description is escaped and verbatim', typeof r.description === 'string' && r.description.trim() !== '' && html.includes(esc(r.description)));
      ok(n + 'each list type is escaped and verbatim', html.includes(esc(r.type)));
    }
    for (const h of hunts) ok(n + 'each printed hunt code, marks and name are escaped and verbatim: ' + h.code,
      html.includes(esc(h.code + (h.marks || []).join(''))) && html.includes(esc(h.name)));
    ok(n + 'field-built title and fallback without truncation', html.includes('<title>' + esc(title) + '</title>'));
    ok(n + 'field-built description and fallback without truncation', JSON.stringify(metaContent(html, 'name', 'description')) === JSON.stringify([description]));
    ok(n + 'canonical and og:url are the absolute page with trailing slash', JSON.stringify(linkHrefs(html, 'canonical')) === JSON.stringify([SITE + p.path]) && metaContent(html, 'property', 'og:url')[0] === SITE + p.path);
    ok(n + 'Open Graph uses page metadata and the hubs image', metaContent(html, 'property', 'og:title')[0] === title && metaContent(html, 'property', 'og:description')[0] === description && metaContent(html, 'property', 'og:image')[0] === metaContent(read('hunting/index.html'), 'property', 'og:image')[0]);
    const ld = ldBlocks(html).map(x => JSON.parse(x));
    ok(n + 'only BreadcrumbList Home > Hunting > Every hunt unit > name', ld.length === 1 && ld[0]['@type'] === 'BreadcrumbList' &&
      JSON.stringify(ld[0].itemListElement.map(x => [x.name, x.item])) === JSON.stringify([
        ['Home', SITE + '/'], ['Hunting', SITE + '/hunting/'], ['Every hunt unit', SITE + '/hunting/units/'], [p.name, SITE + p.path]]));
    const sources = [...html.matchAll(/<p class="fine">(Source:[\s\S]*?)<\/p>/g)].map(m => m[1]);
    ok(n + 'exact four field-built Sources with the correct dates', sources.length === 4 &&
      plain(sources[0]) === `Source: Utah DWR's ${year} hunt boundary lists, pulled ${longDate(pulled)}.` &&
      plain(sources[1]) === `Source: ${hunting.HT._edition.title}, reissued ${longDate(hunting.HT._edition.reissued)}.` &&
      plain(sources[2]) === `Source: Utah DWR ${year} Big Game Field Regulations Guidebook (general seasons).` &&
      plain(sources[3]) === `Source: Utah DWR big game draw results, ${oddsYear}.`);
    ok(n + 'edition PDF linked once with no page anchor; no invented source links', sources.filter(s => /<a\b/.test(s)).length === 1 &&
      (html.match(new RegExp('href="' + hunting.HT._edition.pdf.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"', 'g')) || []).length === 1 &&
      !html.includes(esc(hunting.HT._edition.pdf) + '#'));
    ok(n + 'app button follows Sources and targets this known slug', html.includes('href="/?unit=' + p.slug + '">Open this unit in Ranger Hawk</a>') && html.lastIndexOf('Source:') < html.lastIndexOf('Open this unit in Ranger Hawk'));
    const fxLink = '<a class="btn ghost" href="/?fx=' + p.slug + '">' + FX_WORDS + '</a>';
    ok(n + 'forecast deep link with this slug exactly once, under the species line, in the sheet button\'s words', html.split(fxLink).length === 2 && (html.match(/\?fx=/g) || []).length === 1 && html.indexOf(fxLink) > html.indexOf('<p class="where">') && html.indexOf(fxLink) < html.indexOf('Source:'), html.slice(html.indexOf('<p class="where">'), html.indexOf('<p class="where">') + 400));
    ok(n + 'shared header/footer, disclaimer, styles and no placeholders', html.includes('href="../../../styles.css"') && html.includes('href="../../../page.css"') &&
      html.includes('<a class="brand" href="../../../">') && html.includes(esc(C.DISCLAIMER)) && html.includes('<p>Sources last checked ' + refreshHuman + '.</p>') && balanced(html) === '' && !/\{[A-Za-z_]\w*\}/.test(html));
    const siblingLinks = [...html.matchAll(/<a href="([^"]+)"[^>]*>Open unit<\/a>/g)].map(m => m[1]);
    ok(n + 'every sibling Open unit link goes to a built static unit page', siblingLinks.every(href => UNIT_PAGES.some(x => x.path === href) && exists(fileForUrl(href))));
  }
  console.log('  unit pages: ' + UNIT_PAGES.length + ' pages; ' + longTitles + ' titles over 70 and ' + longDescriptions + ' descriptions over 160 after fallback (untruncated)');
  for (const f of UNIT_FILES) {
    const html = read(f);
    ok(f + ': no relative-clock words outside printed agency fields', unitTemporalHits(html).length === 0, unitTemporalHits(html).join(', '));
    ok(f + ': no wording claims outside printed agency fields', wordingHits(withoutUnitQuotes(html)).length === 0);
    ok(f + ': no buttons, app data targets or executable scripts', !/<button\b|\bdata-(?:unit|draw|fw|fp)\b|<script[^>]*\bsrc\s*=/i.test(html) &&
      (html.match(/<script\b[^>]*>/g) || []).every(t => t === '<script type="application/ld+json">'));
    ok(f + ': internal links resolve, and app-unit links have known slugs', [...html.matchAll(/<a\b[^>]*href="([^"]+)"/g)].every(m => {
      const u = new URL(unesc(m[1]), SITE + '/' + f.replace(/index.html$/, ''));
      return u.origin !== SITE || (exists(fileForUrl(u.href)) && (!u.searchParams.has('unit') || Object.values(hunting.HU.slugs).includes(u.searchParams.get('unit'))));
    }));
  }
  const index = read('hunting/units/index.html'), body = index.match(/<main>([\s\S]*?)<\/main>/)[1];
  const items = [...body.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(m => m[1]);
  const sorted = [...hunting.UNITS].sort((a, b) => a.n.localeCompare(b.n, 'en-US'));
  ok('unit index: exactly one entry per polygon in en-US A-Z order', JSON.stringify(items.map(x => plain(x).split(' — ')[0])) === JSON.stringify(sorted.map(u => u.n)));
  ok('unit index: correct letter headings', JSON.stringify([...body.matchAll(/<h2>([^<]+)<\/h2>/g)].map(m => m[1])) === JSON.stringify([...new Set(sorted.map(u => u.n[0].toLocaleUpperCase('en-US')))]));
  ok('unit index: every eligible unit linked once with ordered species; the others named alone', sorted.every((u, i) => {
    const page = UNIT_PAGES.find(p => p.id === u.id), species = hunting.species.filter(s => UNIT_ROWS.some(r => r.boundary_id === u.id && r.species === s)).join(', ');
    return page ? items[i] === `<a href="${page.path}">${esc(u.n)}</a> &mdash; ${esc(species)}` : items[i] === esc(u.n);
  }));
  ok('unit index: polygons with no list row get no generated page', hunting.UNITS.filter(u => !UNIT_PAGES.some(p => p.id === u.id)).every(u => !unitGenerated.pages.some(p => p.id === u.id)));
  ok('unit index: exact heading, metadata and field-built lead', index.includes('<h1>Every hunt unit, A to Z</h1>') && index.includes('<title>' + C.HUNTING.unitIndex.title + '</title>') &&
    metaContent(index, 'name', 'description')[0] === fill(C.HUNTING.unitIndex.description) &&
    index.includes(esc(`Every polygon in Utah DWR's big game hunt boundary layer, A to Z, with the species each unit is listed for. A unit with no link is a polygon that none of the ${year} hunt lists Ranger Hawk reads names.`)));
  ok('unit index: hunting hub links its index, fishing links only its own', read('hunting/index.html').includes('href="/hunting/units/"') && !read('hunting/index.html').includes('href="/fishing/waters/"') && !read('fishing/index.html').includes('href="/hunting/units/"'));

  /* Invalid eligibility must fail loudly, including empty renderer output. */
  for (const kind of ['rows without slug', 'slug without rows']) {
    const fixture = B.loadUnits(BUILD_DATE), first = UNIT_PAGES[0];
    if (kind === 'rows without slug') delete fixture.HU.slugs[first.name];
    else for (const rows of Object.values(fixture.HU.hunts)) for (let i = rows.length - 1; i >= 0; i--) if (rows[i].boundary_id === first.id) rows.splice(i, 1);
    let stopped = false; try { B.unitPages(fixture); } catch (e) { stopped = e instanceof B.BuildError; }
    ok('unit build rejects ' + kind, stopped);
  }

  /* A real build, with a temporarily injected missing description. Original
     committed JSON bytes and every generated page are restored in finally. */
  const fixturePath = path.join(DOCS, 'data/ut', `hunt_units_${year}.json`), original = fs.readFileSync(fixturePath);
  try {
    const fixture = JSON.parse(original), row = Object.values(fixture.hunts).flat()[0], id = row.boundary_id;
    row.description = '';
    fs.writeFileSync(fixturePath, JSON.stringify(fixture));
    B.build({ date: BUILD_DATE });
    const p = UNIT_PAGES.find(p => p.id === id), html = read(fileOf(p.path)), loader = B.loadUnits(BUILD_DATE);
    const says = `UDWR's ${year} hunt list gives no boundary description for this entry. Read the boundary in the Utah Hunt Planner.`;
    ok('blank description: real built page carries the exact warning once and passes both sweeps', html.split(esc(says)).length === 2 &&
      wordingHits(withoutUnitQuotes(html, loader)).length === 0 && unitTemporalHits(html, loader).length === 0);
    row.description = 'Synthetic official and licensed boundary, now and today, with <unit> & land.';
    fs.writeFileSync(fixturePath, JSON.stringify(fixture));
    B.build({ date: BUILD_DATE });
    const quotedPage = read(fileOf(p.path)), quotedLoader = B.loadUnits(BUILD_DATE);
    ok('unit sweep: real page with a synthetic agency description passes', quotedPage.includes(esc(row.description)) &&
      wordingHits(withoutUnitQuotes(quotedPage, quotedLoader)).length === 0 && unitTemporalHits(quotedPage, quotedLoader).length === 0);
    for (const tag of ['<p class="lead">', '<title>', '<li>']) {
      const close = tag.startsWith('<p') ? '</p>' : tag === '<title>' ? '</title>' : '</li>';
      const injected = tag + esc(row.description) + close + quotedPage;
      ok('unit sweep: the same words in ' + tag + ' still fail', wordingHits(withoutUnitQuotes(injected, quotedLoader)).length === 2 && unitTemporalHits(injected, quotedLoader).length === 2);
    }
  } finally { fs.writeFileSync(fixturePath, original); B.build({ date: BUILD_DATE }); }
  ok('injected descriptions restore all original build bytes', Object.keys(built).every(f => fs.readFileSync(path.join(ROOT, f)).equals(built[f])));

  const unitRoot = path.join(DOCS, 'hunting/units');
  const emptyDir = fs.mkdtempSync(path.join(unitRoot, 'packet6-stale-empty-'));
  const keptDir = fs.mkdtempSync(path.join(unitRoot, 'packet6-stale-kept-'));
  const outside = path.join(DOCS, 'hunting', 'packet6-prune-guard-' + process.pid + '.txt');
  try {
    fs.writeFileSync(path.join(emptyDir, 'index.html'), 'stale generated page');
    fs.writeFileSync(path.join(keptDir, 'index.html'), 'stale generated page');
    fs.writeFileSync(path.join(keptDir, 'keep.txt'), 'other content');
    fs.writeFileSync(outside, 'outside the unit generator');
    B.build({ date: BUILD_DATE });
    ok('unit prune: removes stale index and its empty directory', !fs.existsSync(emptyDir));
    ok('unit prune: preserves other files in a stale unit directory', !fs.existsSync(path.join(keptDir, 'index.html')) && fs.readFileSync(path.join(keptDir, 'keep.txt'), 'utf8') === 'other content');
    ok('unit prune: leaves the rest of hunting untouched', fs.readFileSync(outside, 'utf8') === 'outside the unit generator');
  } finally {
    if (fs.existsSync(emptyDir)) fs.rmSync(emptyDir, { recursive: true });
    fs.rmSync(keptDir, { recursive: true });
    fs.unlinkSync(outside);
  }

  const expires = hunting.edition().expires, before = new Date(expires + 'T12:00:00Z');
  before.setUTCDate(before.getUTCDate() - 1);
  try {
    for (const [date, banner] of [[before.toISOString().slice(0, 10), false], [expires, true]]) {
      const output = B.build({ date }), says = `These are the ${year} hunts. The ${year + 1} guidebooks have not been read into Ranger Hawk yet.`;
      ok('unit edition ' + date + ': banner on every page exactly when due', output.hunting.pages.every(p => read(fileOf(p.path)).includes(esc(says)) === banner));
      ok('unit edition ' + date + ': every unit page and index pass both sweeps', ['hunting/units/index.html'].concat(output.hunting.pages.map(p => fileOf(p.path))).every(f =>
        wordingHits(withoutUnitQuotes(read(f))).length === 0 && unitTemporalHits(read(f)).length === 0));
    }
    console.log('  unit edition boundary from data: ' + before.toISOString().slice(0, 10) + ' / ' + expires);
  } finally { B.build({ date: BUILD_DATE }); }

  const hashes = [];
  for (const zone of ['America/Denver', 'Pacific/Auckland']) {
    const script = `const B=require('./scraper/build_pages.js'),fs=require('fs'),crypto=require('crypto');const r=B.build({date:${JSON.stringify(BUILD_DATE)}}),h=crypto.createHash('sha256');for(const p of r.hunting.pages){const s=fs.readFileSync('docs'+p.path+'index.html','utf8');h.update(s.match(/<main>([\\s\\S]*?)<\\/main>/)[1]);}process.stdout.write(h.digest('hex'));`;
    const child = spawnSync(process.execPath, ['-e', script], { cwd: ROOT, env: Object.assign({}, process.env, { TZ: zone }), encoding: 'utf8' });
    ok('unit page build succeeds under ' + zone, child.status === 0, child.stderr);
    hashes.push(child.stdout);
  }
  ok('all unit-page main HTML is identical under Denver and Auckland', hashes[0].length === 64 && hashes[0] === hashes[1], hashes.join(' / '));
  ok('time-zone builds restore every current-date byte', Object.keys(built).every(f => fs.readFileSync(path.join(ROOT, f)).equals(built[f])));
}

/* ------------------------------------------------------- species lists (I2) */
/* Expectations from the hunt-list rows (UNIT_ROWS) and content.js; never from the builder's output. */
if (SI) {
  const n = p => 'species ' + p.w.slug + ': ';
  ok('species lists: the build writes exactly one list per species a hunt list names on a unit page, in the hunt lists\' order',
    SPECIES_PAGES.length >= 5 && JSON.stringify(speciesGenerated.map(p => p.path)) === JSON.stringify(SPECIES_PAGES.map(p => p.path)), speciesGenerated.map(p => p.path).join(' '));
  const rowSpecies = [...new Set(UNIT_ROWS.map(r => r.species))];
  ok('species lists: every species a hunt-list row names is one the app knows (H_SPECIES in docs/units.js), so none is left without a list', rowSpecies.length >= 5 && rowSpecies.every(x => hunting.species.includes(x)), rowSpecies.filter(x => !hunting.species.includes(x)).join(', '));
  ok('species lists: every slug is a plain slug, used once', SPECIES_PAGES.every(p => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.w.slug)) && new Set(SPECIES_PAGES.map(p => p.w.slug)).size === SPECIES_PAGES.length);
  const hub = read('hunting/index.html');
  ok('species lists: /hunting/ names every list once, after the A-to-Z link and before its own sections',
    hub.includes('<p><a href="' + C.HUNTING.unitIndex.path + '">' + esc(C.HUNTING.unitIndex.label) + '</a></p>\n<section>\n<h2>' + esc(SI.list) + '</h2>\n<ul class="links">\n' +
      SPECIES_PAGES.map(p => `<li><a href="${p.path}">${esc(p.w.h1)}</a></li>`).join('\n') + '\n</ul>\n</section>\n<section>\n<h2>' + esc(C.HUNTING.sections[0].h2) + '</h2>'));
  for (const p of SPECIES_PAGES) {
    const f = fileOf(p.path);
    ok(n(p) + 'the file exists', exists(f));
    if (!exists(f)) continue;
    const html = read(f), url = SITE + p.path, title = speciesFill(p.w.title, p), desc = speciesFill(SI.description, p);
    ok(n(p) + 'one <title>, the content title with the hunt year, 60 characters or fewer', (html.match(/<title>/g) || []).length === 1 && html.includes('<title>' + esc(title) + '</title>') && title.length <= 60 && title.includes(String(hunting.config.hunt_year)), title.length);
    const d = metaContent(html, 'name', 'description');
    ok(n(p) + 'one meta description, the content description, 155 characters or fewer', d.length === 1 && d[0] === desc && desc.length <= 155, d[0] && d[0].length);
    ok(n(p) + 'canonical, og:url, og:title and og:description', linkHrefs(html, 'canonical').join('|') === url && metaContent(html, 'property', 'og:url').join('|') === url &&
      metaContent(html, 'property', 'og:title')[0] === title && metaContent(html, 'property', 'og:description')[0] === desc);
    ok(n(p) + 'one h1, then the lead filled with the count of its units', (html.match(/<h1>/g) || []).length === 1 && html.includes('<h1>' + esc(p.w.h1) + '</h1>\n<p class="lead">' + esc(speciesFill(SI.lead, p)) + '</p>\n'));
    const units = '<section>\n<h2>' + esc(SI.unitsList) + '</h2>\n<ul class="links">\n' + p.units.map(u => `<li><a href="${u.path}">${esc(u.name)}</a></li>`).join('\n') + '\n</ul>\n</section>\n';
    const others = '<section>\n<h2>' + esc(SI.others) + '</h2>\n<ul class="links">\n' + [`<li><a href="${C.HUNTING.unitIndex.path}">${esc(C.HUNTING.unitIndex.label)}</a></li>`]
      .concat(SPECIES_PAGES.filter(o => o !== p).map(o => `<li><a href="${o.path}">${esc(o.w.h1)}</a></li>`)).join('\n') + '\n</ul>\n</section>\n';
    ok(n(p) + 'lists exactly the unit pages whose hunt lists name the species, A to Z, then the other lists', html.includes(units + others));
    const pulled = /\bpulled (\d{4}-\d{2}-\d{2})\b/.exec(hunting.HU._source || '');
    ok(n(p) + 'Sources: the hunt boundary lists and their pull date, then the button', !!pulled && html.includes(`<section>\n<h2>Sources</h2>\n<p class="fine">Source: Utah DWR's ${hunting.config.hunt_year} hunt boundary lists, pulled ${esc(longDate(pulled[1]))}.</p>\n</section>\n<p class="cta"><a class="btn" href="../../../">Open Ranger Hawk</a></p>\n</div>\n</main>`));
    const blocks = ldBlocks(html).map(b => JSON.parse(b)), crumbs = blocks.find(j => j['@type'] === 'BreadcrumbList'), list = blocks.find(j => j['@type'] === 'ItemList');
    ok(n(p) + 'JSON-LD: BreadcrumbList Home, Hunting, this page; ItemList of the unit pages, nothing else', blocks.length === 2 && !!crumbs && !!list &&
      JSON.stringify(crumbs.itemListElement.map(e => [e.position, e.name, e.item])) === JSON.stringify([[1, 'Home', SITE + '/'], [2, 'Hunting', SITE + C.HUNTING.path], [3, p.w.h1, url]]) &&
      list.name === p.w.h1 && list.numberOfItems === p.units.length &&
      JSON.stringify(list.itemListElement) === JSON.stringify(p.units.map((u, i) => ({ '@type': 'ListItem', position: i + 1, name: u.name, url: SITE + u.path }))));
    ok(n(p) + 'no script src, styles three folders up, no noindex, no {placeholder}, every tag closed', !/<script[^>]*\bsrc=/.test(html) &&
      html.includes('<link rel="stylesheet" href="../../../styles.css">\n<link rel="stylesheet" href="../../../page.css">') && !/noindex/.test(html) && !/\{[A-Za-z_][A-Za-z0-9_]*\}/.test(html) && balanced(html) === '', balanced(html));
    ok(n(p) + 'no clock words (now, today, tomorrow)', !(plain(html).match(TEMPORAL) || []).length);
  }
  let stopped = '';
  try { B.speciesPages({ species: ['Elk', 'Wolverine'] }, { pages: [{ species: ['Wolverine'], path: '/hunting/units/x/' }] }); } catch (e) { stopped = e instanceof B.BuildError ? e.message : ''; }
  ok('species lists: a species the hunt lists name with no wording in content.js stops the build, naming it', /"Wolverine"/.test(stopped) && /speciesIndex/.test(stopped), stopped);
  ok('species lists: a species no unit page names gets no list', B.speciesPages({ species: ['Elk', 'Moose'] }, { pages: [{ species: ['Elk'], path: '/hunting/units/x/' }] }).map(p => p.species).join() === 'Elk');
  const spRoot = path.join(DOCS, 'hunting', 'species'), stale = fs.mkdtempSync(path.join(spRoot, 'seo-stale-'));
  try {
    fs.writeFileSync(path.join(stale, 'index.html'), 'stale generated page');
    B.build({ date: BUILD_DATE });
    ok('species prune: removes a stale list and its empty folder, keeps the current lists', !fs.existsSync(stale) && SPECIES_FILES.every(exists));
  } finally { if (fs.existsSync(stale)) fs.rmSync(stale, { recursive: true }); }
  ok('species prune: the build bytes are unchanged', Object.keys(built).every(f => fs.readFileSync(path.join(ROOT, f)).equals(built[f])));
}

/* ------------------------------------------- directory category pages (M2) */
/* Expectations from directory.json and content.js; the drawing is the directory screen's own
   (site.directoryCats, the pieces dirStatic() draws, for one category). */
if (C.DIRECTORY) {
  const n = p => 'directory ' + p.id + ': ';
  ok('directory pages: the build writes exactly one page per category with at least ' + DIR_MIN + ' listings, in the file\'s order',
    B.MIN_LISTINGS === DIR_MIN && DIR_PAGES.length >= 5 && JSON.stringify(dirGenerated.map(p => p.path)) === JSON.stringify(DIR_PAGES.map(p => p.path)), dirGenerated.map(p => p.path).join(' '));
  ok('directory pages: every slug is a plain slug, used once', DIR_PAGES.every(p => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p.w.slug)) && new Set(DIR_PAGES.map(p => p.w.slug)).size === DIR_PAGES.length);
  const ldOf = html => ldBlocks(html).map(b => JSON.parse(b));
  for (const p of DIR_PAGES) {
    const f = fileOf(p.path);
    ok(n(p) + 'the file exists', exists(f));
    if (!exists(f)) continue;
    const html = read(f), url = SITE + p.path, cat = site.directoryCats.find(c => c.id === p.id);
    ok(n(p) + 'one <title>, the content title, 60 characters or fewer', (html.match(/<title>/g) || []).length === 1 && html.includes('<title>' + esc(p.w.title) + '</title>') && p.w.title.length <= 60, p.w.title.length);
    const desc = metaContent(html, 'name', 'description');
    ok(n(p) + 'one meta description, the content description, 155 characters or fewer', desc.length === 1 && desc[0] === p.w.description && desc[0].length <= 155, desc[0] && desc[0].length);
    ok(n(p) + 'canonical and og:url are the page address', linkHrefs(html, 'canonical').join('|') === url && metaContent(html, 'property', 'og:url').join('|') === url);
    ok(n(p) + 'og:title and og:description equal the title and description, and the shared card image', metaContent(html, 'property', 'og:title')[0] === p.w.title &&
      metaContent(html, 'property', 'og:description')[0] === p.w.description && metaContent(html, 'property', 'og:image')[0] === SITE + '/icons/og-image.png' && metaContent(html, 'name', 'twitter:card')[0] === 'summary_large_image');
    ok(n(p) + 'one h1, the content h1, then the lead filled from the count of its listings',
      (html.match(/<h1>/g) || []).length === 1 && html.includes('<h1>' + esc(p.w.h1) + '</h1>\n<p class="lead">' +
      esc(C.DIRECTORY.categoryLead.replace('{listings}', String(p.items.length)).replace('{noun}', p.w.noun)) + '</p>\n'));
    ok(n(p) + 'the body is exactly the directory screen\'s drawing of this category, once', !!cat && cat.html.includes('id="dir-' + p.id + '"') && html.split(cat.html).length === 2);
    ok(n(p) + 'every note of its category in directory.json is on the page, with its link', (DIRJ.categories.find(c => c.id === p.id).notes || []).every(x => html.includes(esc(x.text)) && (!x.url || html.includes('href="' + esc(x.url) + '"'))));
    if (p.id === 'agency_lodging') ok(n(p) + 'the description names where the listings link, and every listing links there',
      /Recreation\.gov or Utah State Parks/.test(p.w.description) && p.items.every(it => /^https:\/\/(www\.)?(recreation\.gov|stateparks\.utah\.gov)\//.test(it.url)), p.items.filter(it => !/^https:\/\/(www\.)?(recreation\.gov|stateparks\.utah\.gov)\//.test(it.url)).map(it => it.url).join(' '));
    ok(n(p) + 'the screen\'s own claims are on the page: every listing free, none paid, not an endorsement',
      html.includes('Every listing is free: none is paid, and a listing is not an endorsement.') && html.includes('Nothing here is legal advice.'));
    ok(n(p) + 'links every listing in its category and no listing of another category',
      p.items.every(it => html.includes('data-dirout="' + it.id + '"')) && DIRJ.items.filter(it => it.category !== p.id).every(it => !html.includes('data-dirout="' + it.id + '"')));
    const blocks = ldOf(html), crumbs = blocks.find(j => j['@type'] === 'BreadcrumbList'), list = blocks.find(j => j['@type'] === 'ItemList');
    ok(n(p) + 'JSON-LD is a BreadcrumbList and an ItemList, nothing else', blocks.length === 2 && !!crumbs && !!list && blocks.every(j => j['@context'] === 'https://schema.org'));
    ok(n(p) + 'BreadcrumbList: Home, Outdoor directory, this page', !!crumbs && JSON.stringify(crumbs.itemListElement.map(e => [e.position, e.name, e.item])) ===
      JSON.stringify([[1, 'Home', SITE + '/'], [2, 'Outdoor directory', SITE + C.DIRECTORY.path], [3, p.w.h1, url]]));
    ok(n(p) + 'ItemList: the h1, the count, and each listing\'s name and own link in page order, nothing more', !!list && list.name === p.w.h1 && list.numberOfItems === p.items.length &&
      JSON.stringify(list.itemListElement) === JSON.stringify(p.items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, url: it.url }))));
    ok(n(p) + 'no address, phone, place or business markup in the structured data', !/"(address|telephone|geo|LocalBusiness|aggregateRating|review|sameAs|priceRange)"/.test(ldBlocks(html).join('\n')));
    const more = '<section>\n<h2>' + esc(C.DIRECTORY.moreList) + '</h2>\n<ul class="links">\n' + [`<li><a href="${C.DIRECTORY.path}">${esc(C.DIRECTORY.wholeDirectory)}</a></li>`]
      .concat(DIR_PAGES.filter(o => o !== p).map(o => `<li><a href="${o.path}">${esc(o.title)}</a></li>`)).join('\n') + '\n</ul>\n</section>\n';
    ok(n(p) + 'after the screen: the whole directory and every other category page, then the button', html.includes(cat.html + '\n' + more + '<p class="cta"><a class="btn" href="../../">Open Ranger Hawk</a></p>\n</div>\n</main>'));
    ok(n(p) + 'no <script src=, no counter pixel, only JSON-LD scripts', !/<script[^>]*\bsrc=/.test(html) && !/goatcounter\.com\/count|new Image|gc\.zgo\.at/i.test(html) &&
      (html.match(/<script\b[^>]*>/g) || []).every(t => t === '<script type="application/ld+json">'));
    ok(n(p) + 'styles.css then page.css, two folders up; the wordmark links home', html.includes('<link rel="stylesheet" href="../../styles.css">\n<link rel="stylesheet" href="../../page.css">') &&
      html.includes('<a class="brand" href="../../"><img src="../../icons/rangerhawk-wordmark.svg" alt="Ranger Hawk" width="154" height="24"></a>'));
    ok(n(p) + 'no noindex, no {placeholder}, every tag closed', !/noindex/.test(html) && !/\{[A-Za-z_][A-Za-z0-9_]*\}/.test(html) && balanced(html) === '', balanced(html));
  }
  /* The whole directory page: its listings as one ItemList, in the page's order (categories in the file's order, A to Z within). */
  const dirHtml = read(fileOf(C.DIRECTORY.path)), dirList = ldOf(dirHtml).find(j => j['@type'] === 'ItemList');
  const shown = DIRJ.categories.flatMap(c => dirItemsOf(c.id));
  ok('directory: an ItemList of every listing, name and own link, in page order', !!dirList && dirList.numberOfItems === DIRJ.items.length &&
    JSON.stringify(dirList.itemListElement.map(e => [e.position, e.name, e.url])) === JSON.stringify(shown.map((it, i) => [i + 1, it.name, it.url])));
  ok('directory: the order of the ItemList is the order of the listings on the page', shown.every((it, i) => i === 0 || dirHtml.indexOf('data-dirout="' + shown[i - 1].id + '"') < dirHtml.indexOf('data-dirout="' + it.id + '"')));
  ok('directory: no address, phone, place, business, rating, review or social profile markup', !/"(address|telephone|geo|LocalBusiness|priceRange|aggregateRating|review|sameAs)"/.test(ldBlocks(dirHtml).join('\n')));

  /* directoryPages(), on made-up input: a small category gets no page; a category the wording file does not name stops the build. */
  const fake = (id, k) => ({ id, title: 'T', html: '', items: Array.from({ length: k }, (_, i) => ({ id: id + '-' + i, name: 'N' + i, url: 'https://e.example/' + i })) });
  ok('directory pages: a category with fewer than ' + DIR_MIN + ' listings gets no page', B.directoryPages({ directoryCats: [fake('outfitter', DIR_MIN - 1)] }).length === 0);
  ok('directory pages: a category at the minimum gets its page', B.directoryPages({ directoryCats: [fake('outfitter', DIR_MIN)] }).length === 1);
  let stopped = '';
  try { B.directoryPages({ directoryCats: [fake('no_such_category', DIR_MIN)] }); } catch (e) { stopped = e instanceof B.BuildError ? e.message : ''; }
  ok('directory pages: a category with listings and no wording in content.js stops the build, naming it', /"no_such_category"/.test(stopped) && /DIRECTORY\.categories/.test(stopped), stopped);

  /* A stale category page (a renamed slug) is removed; other files in its folder and the directory page stay. */
  const dirRoot = path.join(DOCS, 'directory');
  const staleDir = fs.mkdtempSync(path.join(dirRoot, 'seo-stale-empty-')), keptDir = fs.mkdtempSync(path.join(dirRoot, 'seo-stale-kept-'));
  try {
    fs.writeFileSync(path.join(staleDir, 'index.html'), 'stale generated page');
    fs.writeFileSync(path.join(keptDir, 'index.html'), 'stale generated page');
    fs.writeFileSync(path.join(keptDir, 'keep.txt'), 'other content');
    B.build({ date: BUILD_DATE });
    ok('directory prune: removes a stale category page and its empty folder', !fs.existsSync(staleDir));
    ok('directory prune: keeps other files in a stale folder, and the directory page itself', !fs.existsSync(path.join(keptDir, 'index.html')) &&
      fs.readFileSync(path.join(keptDir, 'keep.txt'), 'utf8') === 'other content' && exists('directory/index.html') && DIR_FILES.every(exists));
  } finally {
    if (fs.existsSync(staleDir)) fs.rmSync(staleDir, { recursive: true });
    fs.rmSync(keptDir, { recursive: true });
  }
  ok('directory prune: the build bytes are unchanged', Object.keys(built).every(f => fs.readFileSync(path.join(ROOT, f)).equals(built[f])));
}

/* ------------------------------------------------- links between the pages */
/* Structure, not rules text: which page links to which, so that every unit, water and community
   page is two steps from home. Every expected list comes from the input fields (names, counties,
   slugs), never from what the builder wrote. Waters are tied by county and by nothing else; no page
   ties a water to a hunt unit. */
{
  const reEsc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sections = (html, h2) => [...html.matchAll(new RegExp('<section>\\n<h2>' + reEsc(esc(h2)) + '</h2>\\n<ul class="links">\\n([\\s\\S]*?)\\n</ul>\\n</section>', 'g'))].map(m => m[1].split('\n'));
  const same = (got, want) => JSON.stringify(got.slice().sort()) === JSON.stringify(want.slice().sort());
  const aToZ = names => names.every((n, i) => i === 0 || names[i - 1].localeCompare(n, 'en-US') <= 0);
  const names = items => items.map(li => unesc((/^<li>(?:<a href="[^"]+">)?([^<]*?)(?:<\/a>| &mdash;|<\/li>)/.exec(li) || [])[1] || ''));
  const cta = /<p class="cta"><a class="btn" href="[^"]+">[^<]+<\/a><\/p>\n<\/div>\n<\/main>/;

  /* the two hubs */
  const hunt = read('hunting/index.html'), fish = read('fishing/index.html');
  const huntList = sections(hunt, 'Hunt units, A to Z'), fishList = sections(fish, 'Waters, A to Z');
  ok('hub lists: /hunting/ lists every unit page once, by name, A to Z', huntList.length === 1 && UNIT_PAGES.length > 100 &&
    same(huntList[0], UNIT_PAGES.map(p => `<li><a href="${p.path}">${esc(p.name)}</a></li>`)) && aToZ(names(huntList[0])), huntList.length ? huntList[0].length + ' items' : 'no list');
  /* The fishing hub repeats the every-water page line for line (that page is checked against the fields
     above), so a guidebook name that only points to another entry is on the hub too. */
  const everyWater = ((/<main>([\s\S]*?)<\/main>/.exec(read('fishing/waters/index.html')) || [])[1] || '').split('\n').filter(l => l.startsWith('<li>'));
  const POINTERS = R.waters.filter(w => w.kind === 'pointer').map(w => ({ w, target: WATER_PAGES.find(o => o.id === w.see.water) }));
  ok('hub lists: /fishing/ repeats the every-water page line for line: every guidebook entry and community water, A to Z', fishList.length === 1 &&
    everyWater.length === R.waters.length + COMMUNITY_PAGES.length && JSON.stringify(fishList[0]) === JSON.stringify(everyWater) && aToZ(names(fishList[0])), fishList.length ? fishList[0].length + ' items' : 'no list');
  ok('hub lists: /fishing/ links every water and community page by name and county, and names every pointer with the entry it points to', fishList.length === 1 && FISH_PAGES.length > 150 && POINTERS.length > 20 &&
    FISH_PAGES.every(p => fishList[0].includes(`<li><a href="${p.path}">${esc(p.entry.name)}</a> &mdash; ${esc(countyLine(countyNames(p.entry)))}</li>`)) &&
    POINTERS.every(x => x.target && fishList[0].some(li => li.startsWith(`<li><a href="${x.target.path}">${esc(x.w.name)}</a> &mdash; ${esc(countyLine(countyNames(x.w)))} &mdash; see ${esc(x.target.entry.name)}`))));
  ok('hub lists: each list is the last section, and the page still ends with its button', [hunt, fish].every(h => cta.test(h) && /<\/ul>\n<\/section>\n<p class="cta">/.test(h) && h.lastIndexOf('A to Z</h2>') > h.lastIndexOf('<h2>Sources</h2>')));
  ok('hub lists: no other page carries one', STATIC.filter(d => d.key !== 'hunting' && d.key !== 'fishing').map(d => fileOf(d.c.path)).concat(DETAIL_FILES, DIR_FILES, SPECIES_FILES, REC_FILES, ['index.html', '404.html'])
    .every(f => !/<h2>(?:Hunt units|Waters), A to Z<\/h2>/.test(read(f))));

  /* the footer of every page, and the list on the home page */
  const NAV = [['Hunting in Utah', '/hunting/'], [C.HUNTING.unitIndex.label, '/hunting/units/'], ['Fishing in Utah', '/fishing/'], [C.FISHING.waterIndex.label, '/fishing/waters/']]
    .concat(C.ABOUT ? [[C.ABOUT.label || 'About', '/about/']] : [], [['Privacy', '/privacy/'], ['How Ranger Hawk makes money', '/how-ranger-hawk-makes-money/']], C.DIRECTORY ? [['Outdoor directory', '/directory/']] : []);
  const navOf = (html, re, base) => [...((re.exec(html) || [])[1] || '').matchAll(/<li><a href="([^"]+)"( aria-current="page")?>([^<]*)<\/a><\/li>/g)]
    .map(m => ({ to: new URL(m[1], base).href, label: unesc(m[3]), current: !!m[2] }));
  const wantNav = JSON.stringify(NAV.map(([label, to]) => [label, SITE + to]));
  const footRe = /<nav aria-label="Pages"><ul>\n([\s\S]*?)\n<\/ul><\/nav>/;
  const hubOf = f => f.startsWith('hunting/') ? '/hunting/' : '/fishing/';
  const footPages = STATIC.map(d => ({ f: fileOf(d.c.path), url: SITE + d.c.path, current: SITE + d.c.path }))
    .concat(DETAIL_FILES.map(f => { const url = SITE + '/' + f.replace(/index\.html$/, ''); return { f, url, current: /^(?:fishing\/waters|hunting\/units)\/index\.html$/.test(f) ? url : SITE + hubOf(f) }; }),
      DIR_FILES.map(f => ({ f, url: SITE + '/' + f.replace(/index\.html$/, ''), current: SITE + C.DIRECTORY.path })),
      SPECIES_FILES.map(f => ({ f, url: SITE + '/' + f.replace(/index\.html$/, ''), current: SITE + C.HUNTING.path })),
      REC_FILES.map(f => ({ f, url: SITE + REC.path, current: SITE + C.FISHING.path })),
      [{ f: '404.html', url: SITE + '/404.html', current: null }]);
  const badFoot = [], badCurrent = [];
  for (const p of footPages) {
    const nav = navOf(read(p.f), footRe, p.url), marked = nav.filter(l => l.current).map(l => l.to);
    if (JSON.stringify(nav.map(l => [l.label, l.to])) !== wantNav) badFoot.push(p.f);
    if (JSON.stringify(marked) !== JSON.stringify(p.current ? [p.current] : [])) badCurrent.push(p.f);
  }
  ok('footer: every page links the hubs, both A-to-Z lists and the other pages, in one order', footPages.length > 340 && badFoot.length === 0, badFoot.slice(0, 5).join(', '));
  ok('footer: one link is marked as the current page (the list page marks itself, a unit or water page its hub), and none on the 404', badCurrent.length === 0, badCurrent.slice(0, 5).join(', '));
  const shellNav = navOf((read('index.html').match(/<!-- shell:start -->([\s\S]*?)<!-- shell:end -->/) || [])[1] || '', /<ul>\n([\s\S]*?)\n<\/ul>/, SITE + '/');
  ok('index.html: the shell block links the same pages in the same order', JSON.stringify(shellNav.map(l => [l.label, l.to])) === wantNav && shellNav.every(l => !l.current));

  /* water and community pages: one list for each county the page is in */
  const waterName = p => p.entry.name;
  let listed = 0, lists = 0; const badCounty = [];
  for (const p of FISH_PAGES) {
    const html = read(fileOf(p.path)), mine = countyNames(p.entry).filter((c, i, a) => a.indexOf(c) === i);
    const want = mine.map(c => ({ c, others: FISH_PAGES.filter(o => o !== p && countyNames(o.entry).includes(c)).map(o => `<li><a href="${o.path}">${esc(waterName(o))}</a></li>`)
      .concat(POINTERS.filter(x => x.target && x.target !== p && countyNames(x.w).includes(c)).map(x => `<li><a href="${x.target.path}">${esc(x.w.name)}</a> &mdash; see ${esc(waterName(x.target))}</li>`)) })).filter(x => x.others.length);
    const got = [...html.matchAll(/<h2>Other waters in ([^<]*)<\/h2>/g)].map(m => unesc(m[1]));
    let good = JSON.stringify(got) === JSON.stringify(want.map(x => x.c + ' County')) && cta.test(html);
    for (const x of want) {
      const found = sections(html, `Other waters in ${x.c} County`);
      if (found.length !== 1) { good = false; continue; }
      const ns = names(found[0]);
      good = good && same(found[0], x.others) && aToZ(ns) &&
        new Set(ns).size === ns.length && !ns.includes(waterName(p)) && !found[0].some(li => li.includes(`href="${p.path}"`));
      listed += found[0].length; lists++;
    }
    if (!good) badCounty.push(p.id);
  }
  ok('county lists: each water and community page lists the other waters in each of its counties (pointers with the entry they point to), from the county fields, A to Z, never itself and no name twice',
    badCounty.length === 0 && lists >= FISH_PAGES.length && listed > 2000, badCounty.slice(0, 5).join(', ') + ' (' + lists + ' lists, ' + listed + ' links)');
  ok('county lists: only water and community pages carry one, and no page names a hunt unit beside a water',
    ['index.html', '404.html', 'fishing/waters/index.html'].concat(STATIC.map(d => fileOf(d.c.path)), UNIT_FILES).every(f => !read(f).includes('Other waters in')) &&
    FISH_PAGES.every(p => !read(fileOf(p.path)).includes('/hunting/units/' + '" ') && ![...read(fileOf(p.path)).matchAll(/href="([^"]+)"/g)].some(m => /\/hunting\/units\/[a-z0-9-]+\//.test(m[1]))) &&
    UNIT_PAGES.every(p => ![...read(fileOf(p.path)).matchAll(/href="([^"]+)"/g)].some(m => /\/fishing\/(?:waters|community)\/[a-z0-9-]+\//.test(m[1]))));

  /* steps from home, following the links in each page's own HTML */
  const addresses = ['/'].concat(STATIC.map(d => d.c.path), INDEXES.map(i => i.path), FISH_PAGES.map(p => p.path), UNIT_PAGES.map(p => p.path), SPECIES_PAGES.map(p => p.path), DIR_PAGES.map(p => p.path));
  const known = new Set(addresses), out = new Map(), into = new Map(addresses.map(a => [a, new Set()]));
  for (const a of addresses) {
    const to = new Set();
    for (const m of read(a === '/' ? 'index.html' : fileOf(a)).matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
      if (/^(mailto:|tel:|data:|#|javascript:)/.test(m[1])) continue;
      const u = new URL(m[1], SITE + a);
      if (u.origin === SITE && known.has(u.pathname) && u.pathname !== a) to.add(u.pathname);
    }
    out.set(a, to); to.forEach(t => into.get(t).add(a));
  }
  const steps = new Map([['/', 0]]);
  for (let queue = ['/'], i = 0; i < queue.length; i++) for (const t of out.get(queue[i])) if (!steps.has(t)) { steps.set(t, steps.get(queue[i]) + 1); queue.push(t); }
  const far = FISH_PAGES.concat(UNIT_PAGES).map(p => p.path).filter(a => steps.get(a) !== 2);
  ok('steps from home: every unit, water and community page is two steps from home', far.length === 0, far.slice(0, 5).join(', '));
  ok('steps from home: the hubs and both A-to-Z lists are one step from home and linked from every other page',
    STATIC.map(d => d.c.path).concat(INDEXES.map(i => i.path)).every(a => steps.get(a) === 1 && into.get(a).size === addresses.length - 1));
  ok('steps from home: every species list is two steps from home, linked from /hunting/ and from every other species list',
    SPECIES_PAGES.length >= 5 && SPECIES_PAGES.every(p => steps.get(p.path) === 2 && into.get(p.path).has(C.HUNTING.path) && SPECIES_PAGES.every(o => o === p || into.get(p.path).has(o.path))));
  ok('steps from home: every directory category page is two steps from home, linked from /directory/ and from every other category page',
    DIR_PAGES.length >= 5 && DIR_PAGES.every(p => steps.get(p.path) === 2 && into.get(p.path).has(C.DIRECTORY.path) && DIR_PAGES.every(o => o === p || into.get(p.path).has(o.path))));
  ok('steps from home: a unit page is linked from at least two pages, a water or community page from at least three',
    UNIT_PAGES.every(p => into.get(p.path).size >= 2 && into.get(p.path).has('/hunting/') && into.get(p.path).has('/hunting/units/')) &&
    FISH_PAGES.every(p => into.get(p.path).size >= 3 && into.get(p.path).has('/fishing/') && into.get(p.path).has('/fishing/waters/')));
}

/* ------------------------------------------- last-changed dates in the sitemap */
/* The sitemap's <lastmod> is the day a page's content last changed, kept in page_dates.json. These
   checks hold on any day of the year, including a day a notice ends and every water page changes. */
{
  const stampless = text => text.replace(/Sources last checked \d{1,2} [A-Z][a-z]+ \d{4}\./g, '').replace(/as of noon, [A-Z][a-z]+ \d{1,2}, \d{4}/g, '');
  const sitemapDates = text => new Map([...text.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod><\/url>/g)].map(m => [m[1].slice(SITE.length), m[2]]));
  const fileRel = p => 'docs' + (p === '/' ? '/index.html' : p + 'index.html');
  const restored = () => Object.keys(built).every(f => fs.readFileSync(path.join(ROOT, f)).equals(built[f]));
  const recorded = B.readPageDates(), today = sitemapDates(built['docs/sitemap.xml'].toString()), paths = [...today.keys()];

  ok('page dates: the sitemap covers every address the build dated', paths.length > 300 && JSON.stringify(paths) === JSON.stringify(Object.keys(pageDates)));
  ok('page dates: a page that still matches its recorded hash shows the recorded date; any other shows the build date',
    paths.every(p => today.get(p) === pageDates[p].changed && (recorded[p] && recorded[p].sha === pageDates[p].sha ? pageDates[p].changed === recorded[p].changed : pageDates[p].changed === BUILD_DATE)));
  ok('page dates: a test build does not write page_dates.json', DATES_AT_START !== null && !Object.keys(built).some(f => /page_dates\.json$/.test(f)) && fs.readFileSync(DATES_FILE).equals(DATES_AT_START));

  /* The next Utah day, once the daily refresh has recorded today's pages (written here the way that build
     leaves it, so the check holds even when the saved file is behind the pages). Every page's "as of noon"
     date moves; only a page whose content also moved may take the new date. */
  const next = new Date(Date.parse(BUILD_DATE + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10);
  try {
    fs.writeFileSync(DATES_FILE, JSON.stringify({ pages: pageDates }));
    B.build({ date: next });
    const later = sitemapDates(read('sitemap.xml')), both = [...later.keys()].filter(p => today.has(p));
    const now = p => fs.readFileSync(path.join(ROOT, fileRel(p)), 'utf8'), was = p => built[fileRel(p)].toString();
    const same = both.filter(p => stampless(was(p)) === stampless(now(p))), moved = both.filter(p => !same.includes(p));
    ok('page dates: the next day, a page that changed only in its date stamps keeps its date', same.every(p => later.get(p) === today.get(p)), same.filter(p => later.get(p) !== today.get(p)).slice(0, 5).join(' '));
    ok('page dates: the next day, a page whose content changed, or a new page, takes that day', moved.every(p => later.get(p) === next) && [...later.keys()].filter(p => !today.has(p)).every(p => later.get(p) === next), moved.slice(0, 5).join(' '));
    ok('page dates: the next-day check is not empty (stamps did move on pages that kept their date)', same.some(p => was(p) !== now(p)));
  } catch (err) { ok('page dates: the next-day build succeeds', false, err.message); }
  finally { if (DATES_AT_START) fs.writeFileSync(DATES_FILE, DATES_AT_START); B.build({ date: BUILD_DATE }); }
  ok('page dates: the next-day build restores every current-date build byte', restored());

  /* A newer refresh run moves the footer's "Sources last checked" on every page and no date in the sitemap. */
  const logPath = path.join(DOCS, 'data/ut/changelog.json'), logWas = fs.readFileSync(logPath);
  try {
    const log = JSON.parse(logWas);
    log.runs.unshift({ run: '2099-01-01T00:00:00+00:00', changes: [], errors: [] });
    fs.writeFileSync(logPath, JSON.stringify(log));
    B.build({ date: BUILD_DATE });
    ok('page dates: a newer "Sources last checked" date changes the pages and moves no date',
      read('hunting/index.html').includes('Sources last checked 1 January 2099.') && fs.readFileSync(path.join(DOCS, 'sitemap.xml')).equals(built['docs/sitemap.xml']));
  } catch (err) { ok('page dates: the newer-refresh build succeeds', false, err.message); }
  finally { fs.writeFileSync(logPath, logWas); B.build({ date: BUILD_DATE }); }
  ok('page dates: the newer-refresh build restores every current-date build byte', restored());

  /* The recording build (the daily refresh): a stale hash and a missing entry take the build date, the rest stay. */
  try {
    const stale = unitGenerated.pages[0].path, missing = generated.pages[0].path, edited = Object.assign({}, pageDates);
    edited[stale] = { changed: '2001-01-01', sha: '0000000000000000' };
    delete edited[missing];
    fs.writeFileSync(DATES_FILE, JSON.stringify({ pages: edited }));
    const out = B.build({ date: BUILD_DATE, record: true }), after = B.readPageDates(), dated = sitemapDates(read('sitemap.xml'));
    ok('page dates: a recording build writes page_dates.json, one address a line, in sitemap order', out.files.includes('docs/data/ut/page_dates.json') && JSON.stringify(Object.keys(after)) === JSON.stringify(paths) &&
      paths.every(p => fs.readFileSync(DATES_FILE, 'utf8').includes('\n' + JSON.stringify(p) + ': ' + JSON.stringify(after[p]))));
    ok('page dates: a page whose recorded hash is stale takes the build date and its new hash', after[stale].changed === BUILD_DATE && after[stale].sha === pageDates[stale].sha && dated.get(stale) === BUILD_DATE);
    ok('page dates: a page with no entry takes the build date', !!after[missing] && after[missing].changed === BUILD_DATE && after[missing].sha === pageDates[missing].sha && dated.get(missing) === BUILD_DATE);
    ok('page dates: every other entry is recorded exactly as it was', paths.filter(p => p !== stale && p !== missing).every(p => JSON.stringify(after[p]) === JSON.stringify(pageDates[p]) && dated.get(p) === pageDates[p].changed));
  } catch (err) { ok('page dates: the recording build succeeds', false, err.message); }
  finally { if (DATES_AT_START) fs.writeFileSync(DATES_FILE, DATES_AT_START); B.build({ date: BUILD_DATE }); }
  ok('page dates: the recording build is undone and every current-date build byte restored', restored());

  /* Without a sound page_dates.json every address would be stamped today, so the build stops instead. */
  for (const [name, text] of [['missing', null], ['not JSON', 'not json'], ['without a pages object', '{"pages":[]}'], ['holding a damaged entry', '{"pages":{"/":{"changed":"today","sha":"x"}}}']]) {
    let stopped = false;
    try {
      if (text === null) fs.unlinkSync(DATES_FILE); else fs.writeFileSync(DATES_FILE, text);
      try { B.build({ date: BUILD_DATE, record: true }); } catch (e) { stopped = e instanceof B.BuildError && /page_dates\.json/.test(e.message); }
    } finally { if (DATES_AT_START) fs.writeFileSync(DATES_FILE, DATES_AT_START); }
    ok('page dates: the build stops and writes nothing when page_dates.json is ' + name, stopped && restored());
  }
  ok('page dates: page_dates.json ends byte for byte as it began', DATES_AT_START !== null && fs.readFileSync(DATES_FILE).equals(DATES_AT_START));
}

/* ---------------------------- the state fish records page (SEO plan I12, 2026-12-23) */
{
  const h = read(REC_FILE), rows = RECJ.categories.flatMap(c => c.rows);
  const waterPages = generated.pages, key = n => String(n).toLocaleLowerCase('en-US').replace(/\s+/g, ' ').trim();
  ok('records: records.json has DWR\'s five categories in DWR\'s order, from DWR\'s page', JSON.stringify(RECJ.categories.map(c => c.id)) === JSON.stringify(B.RECORD_IDS) &&
    RECJ.url === 'https://wildlife.utah.gov/fishing/records' && /^\d{4}-\d{2}-\d{2}$/.test(RECJ.checked) && /^\d{4}-\d{2}-\d{2}$/.test(RECJ.changed) && RECJ.changed <= RECJ.checked);
  ok('records: every angler is one word (a first name), and records.json holds no photo or last-name field', rows.length >= 90 && rows.every(r => typeof r.first === 'string' && /^\S*$/.test(r.first) && !/^(?:mr|mrs|ms|miss|dr)\.?$/i.test(r.first) &&
    Object.keys(r).every(k => ['species', 'date', 'weight', 'length', 'girth', 'water', 'first'].includes(k))) && !/images\/records|\.jpe?g|\.webp|"angler":/i.test(JSON.stringify(RECJ)));
  ok('records: head names the page (title, description, canonical, robots)', h.includes(`<title>${esc(REC.title)}</title>`) && REC.title.length <= 60 &&
    h.includes(`<meta name="description" content="${esc(REC.description)}">`) && REC.description.length <= 155 && h.includes(`<link rel="canonical" href="${SITE}${REC.path}">`) && !/noindex/.test(h));
  ok('records: h1, then the lead with the record count', h.includes(`<h1>${esc(REC.h1)}</h1>\n<p class="lead">${esc(REC.lead.replace('{records}', String(rows.length)))}</p>`));
  ok('records: one section per category, DWR\'s heading, a row per record in DWR\'s order', RECJ.categories.every(c => {
    const sec = (h.split(`<h2>${esc(c.title)}</h2>`)[1] || '').split('</table>')[0];
    const got = [...sec.matchAll(/<tr><td>([^<]*)<br>/g)].map(m => unesc(m[1]));
    return JSON.stringify(got) === JSON.stringify(c.rows.map(r => r.species));
  }) && (h.match(/<tr><td>/g) || []).length === rows.length);
  ok('records: each row shows DWR\'s size words, the water, the date and the first name, nothing more', rows.every(r => {
    const size = ['weight', 'length', 'girth'].filter(k => r[k]).map(k => (k === 'girth' ? 'girth ' : '') + r[k]).join(', ').replace(/(\d) (?=[\u00bc-\u00be\u2150-\u215e]|\d+[\u2044\/]\d)/g, '$1\u00a0');
    return h.includes(`, ${esc(r.date)}${r.first ? `, ${esc(REC.caughtBy)} ${esc(r.first)}` : ''}</span></td><td>${esc(size)}</td></tr>`);
  }));
  ok('records: no size can break between a whole number and its fraction', [...h.matchAll(/<\/td><td>([^<]*)<\/td><\/tr>/g)].every(m => !/\d (?:[\u00bc-\u00be\u2150-\u215e]|\d+[\u2044\/]\d)/.test(m[1])));
  ok('records: build_records.py refuses the same words this file\'s wording sweep stops on', fs.readFileSync(path.join(ROOT, 'scraper', 'build_records.py'), 'utf8').includes('SWEPT = re.compile(r"' + WORDS.source + '", re.I)'));
  const linked = [...h.matchAll(/<span class="fdates"><a href="([^"]+)">([^<]*)<\/a>/g)].map(m => ({ href: m[1], name: unesc(m[2]) }));
  ok('records: a water links only to the one water page with its exact name, and every such water is linked', linked.length === rows.filter(r => waterPages.filter(w => key(w.name) === key(r.water)).length === 1).length &&
    linked.every(l => { const m = waterPages.filter(w => key(w.name) === key(l.name)); return m.length === 1 && m[0].path === l.href; }) &&
    rows.every(r => { const m = waterPages.filter(w => key(w.name) === key(r.water)); return (m.length === 1) === h.includes(`<span class="fdates"><a href="${m.length === 1 ? m[0].path : '-'}">${esc(r.water)}</a>`); }), linked.length + ' linked');
  ok('records: DWR\'s footnotes under their tables, word for word, and only those', RECJ.categories.every(c => c.notes.every(n => n.startsWith('*') &&
    ((h.split(`<h2>${esc(c.title)}</h2>`)[1] || '').split('</section>')[0]).includes(`<p class="fine">${esc(n)}</p>`))) && (h.match(/<p class="fine">\*/g) || []).length === RECJ.categories.reduce((n, c) => n + c.notes.length, 0));
  ok('records: the world records section links IGFA\'s public search and prints no IGFA figure', h.includes(`<p><a href="${REC.igfa.href}" rel="noopener">${esc(REC.igfa.label)}</a></p>`) &&
    !/igfa\.org\/member-services\/world-record\/common-name/.test(h) && !/world record[^<]*\d/i.test(h.split(`<h2>${esc(REC.worldH2)}</h2>`)[1].split('</section>')[0]));
  ok('records: DWR\'s 90-day line is quoted, and links DWR\'s records page', h.includes(esc(REC.apply)) && REC.apply.includes('“Submit an application within 90 days of making the catch.”') && h.includes(`<a href="${RECJ.url}" rel="noopener">${esc(REC.applyLink)}</a>`));
  ok('records: sources name DWR\'s page and its read date; the date is a stamp the page-date hash leaves out', h.includes(`<h2>Sources</h2>\n<p class="fine">${esc(REC.source.replace('{read}', new Date(RECJ.checked + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })))}</p>`));
  ok('records: breadcrumb Home > Fishing > the page, and no other markup type', (() => { const ld = [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
    return ld.length === 1 && ld[0]['@type'] === 'BreadcrumbList' && ld[0].itemListElement.map(i => i.name).join('>') === 'Home>Fishing>' + REC.h1; })());
  ok('records: /fishing/ links the records page once', (read(fileOf(C.FISHING.path)).match(new RegExp(`<a href="${REC.path}">`, 'g')) || []).length === 1);
  ok('records: the page ends with its button', /<p class="cta"><a class="btn" href="\.\.\/\.\.\/">Open Ranger Hawk<\/a><\/p>\n<\/div>/.test(h));
  /* a records.json the builder would not write stops the build */
  {
    const f = path.join(ROOT, 'docs', 'data', 'ut', 'records.json'), keep = fs.readFileSync(f);
    const tryWith = d => { fs.writeFileSync(f, JSON.stringify(d)); try { B.recordsPage(generated); return 'built'; } catch (e) { return e instanceof B.BuildError ? 'stopped' : 'crashed: ' + e.message; } finally { fs.writeFileSync(f, keep); } };
    const two = JSON.parse(JSON.stringify(RECJ)); two.categories[0].rows[0].first = 'First Last';
    const fewer = JSON.parse(JSON.stringify(RECJ)); fewer.categories.pop();
    const nowater = JSON.parse(JSON.stringify(RECJ)); nowater.categories[1].rows[0].water = '';
    ok('records: a two-word angler, a missing category or a record with no water stops the build', [two, fewer, nowater].every(d => tryWith(d) === 'stopped'), [two, fewer, nowater].map(tryWith).join(','));
    ok('records: records.json is restored after those checks', fs.readFileSync(f).equals(keep));
  }
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
