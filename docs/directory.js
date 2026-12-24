/* Ranger Hawk - Directory (v58): businesses and public agencies that serve hunters and anglers
   in Utah, listed free: outfitters and guides, game processors, taxidermists, cabins and lodges,
   gear rentals, pack trips, shooting ranges, archery and sporting goods shops, hunter education
   and gun dog trainers. (No meat-donation section: no Utah program's own
   page says it takes hunters' wild game, and the Utah Food Bank lists wild game among what it
   cannot accept, 2026-12-15.)

   data/ut/directory.json is hand-kept, like seasons.json:
     { _note, checked, categories: [{ id, title, sub, notes: [{ text, url, label }] }],
       items: [{ id, name, category, town, county, tags, url, source, checked }] }
   A listing is a link to the business's or agency's own page and nothing else: no street
   address, no phone number, no photo, no person's name. Every listing was found on its own
   site or an agency's list (source), on the date in checked. None is paid. If paid placement
   ever comes, the listing says Paid beside it (CLAUDE.md, Money).

   The same drawing makes the static page at /directory/ (scraper/build_pages.js), so the
   sentences here are the page's sentences too. Shares globals with app.js: $, esc, tab,
   render, query, STATE, DB; with stories.js: STORY_EMAIL; with site.js: siteEvent. */
'use strict';

const DIR_SUBJECT = 'Ranger Hawk directory';
let DIR = { data: null, state: 'idle', cat: 'all' };

/* A listing the screen can show: a name, a known category and an https link of its own. */
function dirValid(j) {
  if (!j || !Array.isArray(j.categories) || !Array.isArray(j.items)) return null;
  const cats = j.categories.filter(c => c && typeof c.id === 'string' && typeof c.title === 'string');
  const known = new Set(cats.map(c => c.id));
  const items = j.items.filter(it => it && typeof it.name === 'string' && it.name.trim() && known.has(it.category)
    && typeof it.url === 'string' && /^https:\/\//.test(it.url) && typeof it.id === 'string' && /^[a-z0-9-]+$/.test(it.id));
  return { checked: typeof j.checked === 'string' ? j.checked : '', categories: cats, items };
}

async function dirLoad() {
  if (DIR.state !== 'idle') return;
  DIR.state = 'loading';
  try {
    const r = await fetch('data/' + STATE + '/directory.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    const d = dirValid(await r.json());
    if (!d) throw new Error('no categories or items');
    DIR.data = d; DIR.state = 'ready';
  } catch (e) { DIR.data = null; DIR.state = 'failed'; }
  if (typeof tab !== 'undefined' && tab === 'directory' && typeof DB !== 'undefined' && DB.seasons && DB.config) render();
}

/* "Kamas, Summit County" or the town alone; agencies that serve the whole state say so. */
function dirWhere(it) {
  const c = String(it.county || '').trim();
  return [String(it.town || '').trim(), c && !/^statewide$/i.test(c) ? c + ' County' : ''].filter(Boolean)
    .filter((x, i, a) => a.indexOf(x) === i).join(', ');
}
/* A-Z by name within a category. */
const dirSort = list => list.slice().sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));

function dirRow(it) {
  const tags = (Array.isArray(it.tags) ? it.tags : []).filter(t => typeof t === 'string' && t).slice(0, 4);
  const sub = [dirWhere(it), tags.join(', ')].filter(Boolean).map(esc).join(' &middot; ');
  return `<a class="row" href="${esc(it.url)}" target="_blank" rel="noopener" data-dirout="${esc(it.id)}" style="--g:var(--accent);text-decoration:none">
      <span class="pill"></span><span><span class="t">${esc(it.name)}</span>${sub ? `<span class="s">${sub}</span>` : ''}</span><span class="v">&rsaquo;</span></a>`;
}

/* A category's notes: the agency's own rule or list, linked, in its words. */
function dirNotes(c) {
  const n = (Array.isArray(c.notes) ? c.notes : []).filter(x => x && typeof x.text === 'string' && x.text);
  if (!n.length) return '';
  return `<ul class="dirnotes">${n.map(x => `<li class="note">${esc(x.text)}${x.url && /^https:\/\//.test(x.url) ? ` <a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label || 'Source')}</a>` : ''}</li>`).join('')}</ul>`;
}

function dirSection(c, items) {
  const head = (c.sub ? `<p class="note">${esc(c.sub)}</p>` : '') + dirNotes(c);
  return `<div class="sec-title" id="dir-${esc(c.id)}">${esc(c.title)}</div><div class="card">${head ? `<div class="card-b">${head}</div>` : ''}
    ${items.length ? dirSort(items).map(dirRow).join('') : '<p class="empty">None listed yet.</p>'}</div>`;
}

function dirIntro(d) {
  return `<div class="card"><div class="card-b"><p class="note">Businesses and public agencies that serve hunters and anglers in Utah. Every listing is free: none is paid, and a listing is not an endorsement. Each one links to the business's or agency's own page, so check licences, prices and dates with them.</p>
    ${d && d.checked ? `<p class="note">Listings checked on or after ${esc(dirDate(d.checked))}.</p>` : ''}</div></div>`;
}
function dirDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return String(s || '');
  return `${+m[3]} ${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][+m[2] - 1]} ${m[1]}`;
}

function dirListed() {
  const email = typeof STORY_EMAIL === 'string' ? STORY_EMAIL : '';
  if (!email) return '';
  const mail = `mailto:${email}?subject=${encodeURIComponent(DIR_SUBJECT)}`;
  return `<div class="sec-title">Get your business listed</div><div class="card"><div class="card-b">
    <p class="note">Run a business that hunters or anglers use in Utah? Email <a href="${esc(mail)}">${esc(email)}</a> with its name, its town and its website to be listed free, or to correct or remove a listing.</p></div></div>`;
}

const DIR_FINE = `<p class="fine">Ranger Hawk is a personal project, not affiliated with the Utah Division of Wildlife Resources or any business listed here. Nothing here is legal advice.</p>`;

/* --------------------------------------------------------------- the screen --- */
function vDirectory() {
  if (DIR.state === 'idle') dirLoad();
  const d = DIR.data;
  let h = dirIntro(d);
  if (!d) return h + `<p class="empty">${DIR.state === 'failed' ? 'The directory did not load. It needs a signal the first time.' : 'Loading the directory.'}</p>` + dirListed() + DIR_FINE;
  const cats = d.categories.filter(c => d.items.some(it => it.category === c.id) || (c.notes || []).length);
  if (DIR.cat !== 'all' && !cats.some(c => c.id === DIR.cat)) DIR.cat = 'all';
  h += `<div class="chipsrow">` + [['all', 'All']].concat(cats.map(c => [c.id, c.title])).map(([id, t]) =>
    `<button class="chip" data-dircat="${esc(id)}" aria-pressed="${DIR.cat === id}">${esc(t)}</button>`).join('') + `</div>`;
  h += `<input class="search" id="q" placeholder="Search a name, town or what they offer" value="${esc(query)}">`;
  const q = String(query || '').toLowerCase().trim();
  const hit = it => !q || [it.name, it.town, it.county, ...(Array.isArray(it.tags) ? it.tags : [])].join(' ').toLowerCase().indexOf(q) >= 0;
  const shown = cats.filter(c => DIR.cat === 'all' || c.id === DIR.cat);
  let any = 0;
  for (const c of shown) {
    const items = d.items.filter(it => it.category === c.id && hit(it));
    if (q && !items.length) continue;
    any += items.length;
    h += dirSection(c, items);
  }
  if (q && !any) h += `<p class="empty">Nothing listed matches “${esc(query)}”.</p>`;
  return h + dirListed() + DIR_FINE;
}

/* The static page: every category, every listing, no chips and no search box. */
function dirStatic(j) {
  const d = dirValid(j);
  if (!d) return '';
  const cats = d.categories.filter(c => d.items.some(it => it.category === c.id) || (c.notes || []).length);
  return dirIntro(d) + cats.map(c => dirSection(c, d.items.filter(it => it.category === c.id))).join('') + dirListed() + DIR_FINE;
}

document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-dircat],[data-dirout]');
  if (!t) return;
  if (t.dataset.dircat) { DIR.cat = t.dataset.dircat; render(); return; }
  /* A tap on a listing is counted by its id alone, through the visitor count's own switch (site.js). */
  if (t.dataset.dirout && typeof siteEvent === 'function') siteEvent('dir-' + t.dataset.dirout);
});
