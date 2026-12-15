/* Ranger Hawk - Picks (v56): a free guessing game with no entry fee and no prize.

   Each question asks which of three bands an agency's reading will fall in on a date: the
   snow depth at a SNOTEL gauge, or the Great Salt Lake south arm level. The questions are
   data/ut/picks_questions.json, set by hand with the bands cut at the gauge's own history.
   The answers are data/ut/picks_results.json, written once by scraper/build_picks.py after
   noon Utah time two days past the date, and never changed after that.

   Your picks are saved in this phone's localStorage and go nowhere:
     ha.picks   JSON object, { question id: band id }
   Nothing here is counted, shared or sent. Picks lock at 00:00 America/Denver on the
   question's date, whatever time zone the phone is set to.

   Shares globals with app.js: $, esc, fmt, d0, tab, render, DB. */
'use strict';

const PK_KEY = 'ha.picks';
let PK = { questions: null, results: null, state: 'idle' };

/* ------------------------------------------------------------------ time --- */
/* Utah's wall clock, read from the browser's own time-zone rules, so a phone set to another
   zone and the days the clocks change both come out right. */
const PK_DENVER = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Denver', hourCycle: 'h23',
  year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
function pkOffset(ms) {   // Denver's offset from UTC at an instant, in ms (negative)
  const p = {};
  PK_DENVER.formatToParts(new Date(ms)).forEach(x => { if (x.type !== 'literal') p[x.type] = Number(x.value); });
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}
/* The instant it is `hour`:00 on the Utah date 'YYYY-MM-DD'. */
function pkInstant(ymd, hour) {
  const [y, m, d] = ymd.split('-').map(Number), guess = Date.UTC(y, m - 1, d, hour);
  let t = guess - pkOffset(guess);
  const again = pkOffset(t);
  if (guess - again !== t) t = guess - again;
  return t;
}
/* 'YYYY-MM-DD' plus a whole number of calendar days. */
function pkPlus(ymd, n) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
const pkDate = ymd => fmt(d0(ymd));

/* open: picks can change; closed: the date has begun in Utah and the result is not in; settled: it is. */
function pkStatus(q) {
  if (PK.results && Object.prototype.hasOwnProperty.call(PK.results, q.id)) return 'settled';
  return Date.now() >= pkInstant(q.date, 0) ? 'closed' : 'open';
}

/* ---------------------------------------------------------------- bands ---- */
/* lo is inclusive, hi is exclusive, an open end is null: a value on a cut point is in the band above. */
function pkBand(q, value) {
  const b = (q.bands || []).find(x => (x.lo == null || value >= x.lo) && (x.hi == null || value < x.hi));
  return b ? b.id : null;
}

/* -------------------------------------------------------------- storage ---- */
function pkRead() {
  try {
    const v = JSON.parse(localStorage.getItem(PK_KEY));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (e) { return {}; /* none, bad JSON or private mode */ }
}
function pkWrite(picks) { try { localStorage.setItem(PK_KEY, JSON.stringify(picks)); } catch (e) { /* private mode: the pick lasts until the page closes */ } }
/* A tap on a band. Open questions only; tapping the chosen band again clears the pick. */
function pkChoose(qid, bid) {
  const q = ((PK.questions && PK.questions.questions) || []).find(x => x.id === qid);
  if (!q || pkStatus(q) !== 'open' || !q.bands.some(b => b.id === bid)) return false;
  const picks = pkRead();
  if (picks[qid] === bid) delete picks[qid]; else picks[qid] = bid;
  pkWrite(picks);
  return true;
}

/* ----------------------------------------------------------------- data ---- */
async function pkLoad() {
  if (PK.state !== 'idle') return;
  PK.state = 'loading';
  const grab = async f => {
    try {
      const r = await fetch('data/' + STATE + '/' + f, { cache: 'no-cache' });
      if (!r.ok) throw new Error(r.status);
      const j = await r.json();
      return j && j.offline ? null : j;
    } catch (e) { return null; }
  };
  const [q, r] = await Promise.all([grab('picks_questions.json'), grab('picks_results.json')]);
  PK.questions = q && Array.isArray(q.questions) ? q : { questions: [] };
  PK.results = r && typeof r === 'object' && !Array.isArray(r) ? r : {};
  PK.state = q ? 'ready' : 'failed';
  if (typeof tab !== 'undefined' && tab === 'picks') render();
}

/* ------------------------------------------------------------ the screen --- */
/* The reading the app already holds for this question's gauge, from snow.json or lake_level.json. */
function pkLast(q) {
  if (q.kind === 'snow') {
    const s = DB.snow && (DB.snow.stations || []).find(x => x.station === q.site);
    return s && s.depth_in != null && s.date ? `Last read ${s.depth_in} in on ${esc(pkDate(s.date))}` : '';
  }
  const s = DB.lake && (DB.lake.sites || []).find(x => x.site === q.site);
  return s && s.elev_ft != null && s.at ? `Last read ${s.elev_ft.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ft on ${esc(fmt(new Date(s.at)))}` : '';
}
const pkQuestion = q => q.kind === 'snow'
  ? `Snow depth at ${esc(q.place)} SNOTEL on ${esc(pkDate(q.date))}`
  : `${esc(q.place)} level on ${esc(pkDate(q.date))}`;
const pkSafeUrl = u => /^https:\/\//.test(String(u || '')) ? String(u) : '';

function pkCard(q, picks) {
  const status = pkStatus(q), mine = picks[q.id], res = PK.results[q.id];
  const chosen = q.bands.find(b => b.id === mine);
  const last = pkLast(q);
  let h = `<div class="card pk"><div class="card-b"><p class="pk-q"><b>${pkQuestion(q)}</b></p>${last ? `<p class="note">${last}</p>` : ''}
    <div class="pkbands" role="group" aria-label="Your pick">${q.bands.map(b =>
      `<button class="btn ghost" data-pick="${esc(q.id)}|${esc(b.id)}" aria-pressed="${mine === b.id}"${status === 'open' ? '' : ' disabled'}>${esc(b.label)}</button>`).join('')}</div>`;
  if (status === 'open') h += `<p class="note pk-s">Open through ${esc(pkDate(pkPlus(q.date, -1)))}, Utah time.</p>`;
  else if (status === 'closed') h += `<p class="note pk-s">Closed. Settles after noon Utah time on ${esc(pkDate(pkPlus(q.date, 2)))}.</p>`;
  else {
    const right = pkBand(q, res.value) === mine && !!chosen;
    const url = pkSafeUrl(res.source_url || q.source_url);
    h += `<p class="note pk-s">${esc(q.source)}: ${esc(res.value)} ${esc(res.unit || q.unit)} on ${esc(pkDate(res.date || q.date))}.<br>${
      chosen ? `Your pick: ${esc(chosen.label)}. ${right ? 'Right.' : 'Not this time.'}` : 'You did not pick.'}${
      url ? `<br><a href="${esc(url)}" target="_blank" rel="noopener">${esc(q.source)} data</a>` : ''}</p>`;
  }
  return h + '</div></div>';
}

/* The count of settled questions the hunter picked, and how many of those were right. */
function pkTally(picks) {
  let m = 0, n = 0;
  for (const q of (PK.questions && PK.questions.questions) || []) {
    const res = PK.results && Object.prototype.hasOwnProperty.call(PK.results, q.id) ? PK.results[q.id] : null;
    if (!res || !q.bands.some(b => b.id === picks[q.id])) continue;
    m++;
    if (pkBand(q, res.value) === picks[q.id]) n++;
  }
  return { n, m };
}

function vPicks() {
  if (PK.state === 'idle') pkLoad();
  let h = `<div class="card"><div class="card-b"><p class="note">Free to play. No entry fee and no prize. Your picks stay on this phone.</p></div></div>`;
  const list = (PK.questions && PK.questions.questions) || [];
  if (!PK.questions) return h + '<p class="empty">Loading the questions.</p>';
  if (!list.length) return h + '<p class="empty">No questions right now.</p>';
  const picks = pkRead();
  h += list.map(q => pkCard(q, picks)).join('');
  h += `<p class="fine">How picks are settled: by the value the agency reports when Ranger Hawk first checks after noon Utah time two days after the date. Later corrections by the agency do not change the result.</p>`;
  const t = pkTally(picks);
  if (t.m >= 1) h += `<div class="card"><div class="card-b"><p class="pk-tally"><b>${t.n} of ${t.m} settled picks right.</b></p></div></div>`;
  return h;
}

document.addEventListener('click', e => {
  const t = e.target.closest && e.target.closest('[data-pick]');
  if (!t) return;
  const [qid, bid] = String(t.dataset.pick).split('|');
  if (pkChoose(qid, bid)) render();
});
