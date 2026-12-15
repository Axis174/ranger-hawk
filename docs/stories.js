/* Ranger Hawk - Stories (v56): stories hunters and anglers send by email, which Ranger Hawk
   reads and publishes in part, by first name only.

   data/ut/stories.json is hand-edited, like seasons.json: { _note, items: [] }. An item is
   { id, first_name, title, date, region (optional: a unit, a water or a region, never a
   spot), body (an array of plain-text paragraphs), featured (true or false) }.
   Nothing is posted from the phone: the app sends nothing anywhere, and the Send yours link
   only opens the phone's own mail app. The one featured story, if there is one, also shows
   on Today as a small card.

   Shares globals with app.js: $, esc, fmt, d0, tab, render. */
'use strict';

/* The address stories are sent to. The one place it is written. */
const STORY_EMAIL = 'pete@rangerhawk.com';
const STORY_SUBJECT = 'Ranger Hawk story';

let ST = { items: null, state: 'idle' };

async function stLoad() {
  if (ST.state !== 'idle') return;
  ST.state = 'loading';
  try {
    const r = await fetch('data/' + STATE + '/stories.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    if (!j || !Array.isArray(j.items)) throw new Error('no items');
    ST.items = j.items.filter(s => s && typeof s.id === 'string' && typeof s.title === 'string' && Array.isArray(s.body));
    ST.state = 'ready';
  } catch (e) { ST.items = []; ST.state = 'failed'; }
  /* The featured card is on Today and the stories are on their own screen: redraw whichever is up,
     once app.js has its own data (the first draw is its job, not this one's). */
  if (typeof tab !== 'undefined' && (tab === 'stories' || tab === 'today') && typeof DB !== 'undefined' && DB.seasons && DB.config) render();
}

/* Newest first; stories on the same date stay in the file's order. */
function stSorted() {
  return (ST.items || []).map((s, i) => ({ s, i }))
    .sort((a, b) => String(b.s.date || '').localeCompare(String(a.s.date || '')) || a.i - b.i).map(x => x.s);
}
const stFeatured = () => stSorted().find(s => s.featured === true) || null;

/* The first paragraph cut at a word boundary near 200 characters. */
function stExcerpt(text, max = 200) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return { text: t, cut: false };
  let c = t.slice(0, max + 1);
  const sp = c.lastIndexOf(' ');
  c = (sp > 0 ? c.slice(0, sp) : t.slice(0, max)).replace(/[\s,;:.\-]+$/, '');
  return { text: c, cut: true };
}

/* ------------------------------------------------------------ the screen --- */
function stItem(s) {
  const meta = [s.first_name, s.region, s.date ? fmt(d0(s.date)) : ''].filter(Boolean).map(esc).join(' &middot; ');
  return `<div class="card story" id="story-${esc(s.id)}"><div class="card-b"><p class="st-t"><b>${esc(s.title)}</b></p>
    <p class="note">${meta}</p>${s.body.map(p => `<p class="st-p">${esc(p)}</p>`).join('')}</div></div>`;
}

function vStories() {
  if (ST.state === 'idle') stLoad();
  let h = '';
  const list = stSorted();
  if (ST.items && !list.length) h += `<p class="empty">No stories yet. Yours could be the first.</p>`;
  else if (!ST.items) h += `<p class="empty">Loading the stories.</p>`;
  else h += list.map(stItem).join('');
  const mail = `mailto:${STORY_EMAIL}?subject=${encodeURIComponent(STORY_SUBJECT)}`;
  h += `<div class="sec-title">Send yours</div><div class="card"><div class="card-b priv">
    <p class="note">Send your story by email to <a href="${esc(mail)}">${esc(STORY_EMAIL)}</a>. Ranger Hawk reads every one and publishes some, with your first name only.</p>
    <ul>
      <li>Leave out exact spots. A unit, a water or a region is enough.</li>
      <li>Leave out trail camera pictures, and where and when they show an animal.</li>
      <li>Text only for now. Photos are not published.</li>
      <li>You must be 13 or older to send a story. A parent can send one for a younger hunter.</li>
      <li>Before publishing, we take out last names, exact spots and trail camera details.</li>
    </ul></div></div>`;
  return h;
}

/* The one featured story on Today, after the conditions panel and before the lists. Nothing at
   all (not an empty box) when no story is featured, so Today is what it was before v56. */
function cardFeatured() {
  const s = stFeatured();
  if (!s) return '';
  const first = stExcerpt(s.body[0]);
  const meta = [s.first_name, s.date ? fmt(d0(s.date)) : ''].filter(Boolean).map(esc).join(' &middot; ');
  return `<div class="sec-title">Featured story</div><div class="card feat"><div class="card-b"><p class="st-t"><b>${esc(s.title)}</b></p>
    <p class="note">${meta}</p>${first.text ? `<p class="st-p">${esc(first.text)}${first.cut ? '&hellip;' : ''}</p>` : ''}
    <p class="note"><button class="btn ghost" data-story="${esc(s.id)}">Read the story</button></p>
    <p class="fine" style="padding:6px 0 0">Chosen by Ranger Hawk.</p></div></div>`;
}

document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-story]');
  if (!t) return;
  tab = 'stories'; render();
  const el = $('story-' + t.dataset.story);
  if (el && el.scrollIntoView) el.scrollIntoView(); else window.scrollTo(0, 0);
});

/* The featured card needs the stories before the hunter ever opens the Stories screen. */
stLoad();
