/* Ranger Hawk - hunt forecast: seven days of weather, light, moon and an
   honest read on mule deer and elk movement, for one spot.

   The big apps sell a "deer movement" score with a percentage from a black box. This screen shows
   the same week in the National Weather Service's own words and then says
   WHICH things in it matter for mule deer and elk, in which direction, and how
   sure the research is. No percentage, because nobody can honestly give one.

   The spot is where the hunter is standing, a hunt unit, an access point, or
   the home town. Weather: api.weather.gov (US government work, no key). Sun
   and moon: computed on the phone with SunCalc. The last forecast for each
   spot stays in localStorage so the week is still there with no signal, marked
   with when it was fetched. Nothing about the hunter leaves the phone except
   the coordinates the weather service needs to pick its grid cell.

   Snow on the ground comes from the four SNOTEL gauges in data/ut/snow.json
   (DB.snow, refreshed nightly) when one is within 25 miles of the spot. A
   static unit page opens this screen with ?fx=<unit-slug>. Two taps, the
   species and "Why these factors", are counted by name alone (site.js).

   Loaded after units.js; shares app.js globals ($, esc, clock, SUN, UNITS, DB,
   tab, render, openSheet, closeSheet, legalLight, anchorById, anchorId,
   unitsAt, hUnit, unitLink, miles, units, HU). */
'use strict';

const FX = { spot: null, species: 'deer', cache: {}, loading: null, error: null };
try {
  const saved = JSON.parse(localStorage.getItem('ha.fx') || '{}');
  if (saved && saved.spot && isFinite(saved.spot.lat) && isFinite(saved.spot.lon)) FX.spot = saved.spot;
  if (saved && (saved.species === 'deer' || saved.species === 'elk')) FX.species = saved.species;
} catch (e) { /* private mode or bad JSON */ }
const fxSave = () => { try { localStorage.setItem('ha.fx', JSON.stringify({ spot: FX.spot, species: FX.species })); } catch (e) { /* private mode */ } };

const FX_TTL = 90 * 60000;          // refresh a forecast older than this when there is signal
const FX_KEEP = 3;                  // spots kept on the phone
const FX_CARRY = 36 * 3600000;      // this morning's low is carried forward only from a forecast this fresh
const FX_TZ = 'America/Denver';     // all of Utah
const FX_TIER = { Strong: 'var(--elk)', Good: 'var(--brand)', Fair: 'var(--faint)', Slow: 'var(--warn)' };
const fxKey = s => s.lat.toFixed(2) + ',' + s.lon.toFixed(2);
const fxDF = new Intl.DateTimeFormat('en-CA', { timeZone: FX_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const fxHF = new Intl.DateTimeFormat('en-US', { timeZone: FX_TZ, hour: 'numeric', hourCycle: 'h23' });
const fxWF = new Intl.DateTimeFormat('en-US', { timeZone: FX_TZ, weekday: 'long' });
const fxLF = new Intl.DateTimeFormat('en-US', { timeZone: FX_TZ, weekday: 'short', month: 'short', day: 'numeric' });
const fxDay = iso => fxDF.format(new Date(iso));
const fxHour = iso => parseInt(fxHF.format(new Date(iso)), 10);
const fxMph = s => { const m = /(\d+)(?:\s*to\s*(\d+))?\s*mph/.exec(String(s || '')); return m ? +(m[2] || m[1]) : null; };
const fxNow = () => (typeof units !== 'undefined' && units.now != null) ? units.now : Date.now();

/* ------------------------------------------------------------------ spot ---- */
function fxSpot() {
  if (FX.spot && isFinite(FX.spot.lat) && isFinite(FX.spot.lon)) return FX.spot;
  const a = typeof anchorById === 'function' && typeof anchorId === 'function' ? anchorById(anchorId()) : null;
  return a ? { lat: a.lat, lon: a.lon, label: a.label, kind: 'town' } : { lat: 40.7608, lon: -111.8911, label: 'Salt Lake City', kind: 'town' };
}
/* The centre of a hunt unit for weather: the area centre of its largest outer
   ring, which can sit outside a crescent-shaped unit and is still the right
   grid cell for the week ahead. The sheet says it is the centre, not a spot. */
function fxUnitSpot(u) {
  let best = null, bestArea = 0;
  for (const poly of u.p || []) {
    const ring = poly && poly[0];
    if (!ring || ring.length < 3) continue;
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
      a += f; cx += (ring[j][0] + ring[i][0]) * f; cy += (ring[j][1] + ring[i][1]) * f;
    }
    if (a && Math.abs(a) > bestArea) { bestArea = Math.abs(a); best = { lon: cx / (3 * a), lat: cy / (3 * a) }; }
  }
  if (!best) best = { lon: (u.bb[0] + u.bb[2]) / 2, lat: (u.bb[1] + u.bb[3]) / 2 };
  return { lat: +best.lat.toFixed(4), lon: +best.lon.toFixed(4), label: u.n, kind: 'unit', id: u.id, units: [u.n] };
}
function fxSetSpot(spot) {
  FX.spot = spot; FX.error = null; fxSave();
  if (typeof closeSheet === 'function') closeSheet();
  tab = 'forecast'; render();
  try { window.scrollTo(0, 0); } catch (e) { /* no window */ }
}
function fxLocate() {
  if (!navigator.geolocation) { FX.error = { key: 'gps', msg: 'This phone is not sharing location with the app.' }; render(); return; }
  FX.loading = { key: 'gps' }; render();
  navigator.geolocation.getCurrentPosition(pos => {
    const lat = +pos.coords.latitude.toFixed(4), lon = +pos.coords.longitude.toFixed(4);
    const here = typeof unitsAt === 'function' && UNITS ? unitsAt(lon, lat) : [];
    FX.loading = null;
    fxSetSpot({ lat, lon, label: here.length ? 'Where I am: ' + here[0].n : 'Where I am', kind: 'gps', units: here.map(u => u.n) });
  }, err => { FX.loading = null; FX.error = { key: 'gps', msg: 'No GPS fix: ' + (err.message || 'location was refused') + '.' }; render(); },
  { enableHighAccuracy: false, timeout: 20000, maximumAge: 120000 });
}
/* ?fx=<unit-slug> opens the app on this screen with that unit as the spot: the
   static unit pages link here. Read once, after the unit shapes and slugs are
   on the phone (unitsLoad calls fxOpenLink), never in a static renderer. An
   unknown slug opens the screen on the last spot. With ?unit= as well, this
   screen wins and units.js opens no sheet. */
let fxParamRead = false, fxParam = null, fxParamOpened = false;
function fxUnitParam() {
  if (typeof units !== 'undefined' && units.static) return null;
  if (!fxParamRead) {
    fxParamRead = true;
    try { fxParam = new URLSearchParams(location.search).get('fx'); } catch (e) { /* no location */ }
  }
  return fxParam;
}
function fxOpenLink() {
  if (fxParamOpened || (typeof units !== 'undefined' && units.static)) return false;
  const slug = fxUnitParam();
  if (!slug || typeof HU === 'undefined' || !HU || !HU.slugs || !UNITS) return false;
  fxParamOpened = true;
  const name = Object.keys(HU.slugs).find(n => HU.slugs[n] === slug);
  const u = name && UNITS.find(x => x.n === name);
  if (u) fxSetSpot(fxUnitSpot(u));
  else { tab = 'forecast'; render(); }
  return true;
}

/* --------------------------------------------------------------- storage ---- */
function fxStored(key) { try { return JSON.parse(localStorage.getItem('ha.fx.' + key) || 'null'); } catch (e) { return null; } }
function fxStore(key, rec) {
  try {
    localStorage.setItem('ha.fx.' + key, JSON.stringify(rec));
    const keys = JSON.parse(localStorage.getItem('ha.fx.keys') || '[]').filter(k => k !== key);
    keys.unshift(key);
    keys.splice(FX_KEEP).forEach(k => localStorage.removeItem('ha.fx.' + k));
    localStorage.setItem('ha.fx.keys', JSON.stringify(keys));
  } catch (e) { /* private mode or full */ }
}
function fxRecord(key) {
  if (!FX.cache[key]) { const s = fxStored(key); if (s && s.periods) FX.cache[key] = s; }
  return FX.cache[key] || null;
}

/* ----------------------------------------------------------------- fetch ---- */
/* The weather service answers a 500 now and then; one retry covers it. The
   grid URLs for a spot never change, so they are kept with the record. */
async function fxJson(url, tries = 2) {
  for (let i = 1; ; i++) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), 15000) : null;
    try {
      const r = await fetch(url, { headers: { Accept: 'application/geo+json' }, signal: ctl ? ctl.signal : undefined });
      if (!r.ok) { const e = new Error('weather service answered ' + r.status); e.status = r.status; throw e; }
      return await r.json();
    } catch (e) { if (i >= tries || (e.status >= 400 && e.status < 500)) throw e; }   // a 4xx will not change on a retry
    finally { if (timer) clearTimeout(timer); }
  }
}
/* Grid layers come as (UTC validTime, SI value) chunks; keep what the day rows sum, and each
   chunk's length in hours (h) so the gust figure can tell a daylight chunk from a night one. */
const fxSpan = iso => { const m = /P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/.exec(iso || ''); return m ? ((+m[1] || 0) * 24 + (+m[2] || 0)) * 3600000 + (+m[3] || 0) * 60000 : 0; };
function fxGrid(g, name, scale) {
  const layer = g && g.properties && g.properties[name];
  // A chunk is dated by its midpoint: a six-hour chunk starting at 23:00 belongs to the next day, which matters once the clocks go back.
  return (layer && layer.values || []).filter(v => v.value != null).map(v => { const [start, dur] = v.validTime.split('/'); return { s: new Date(Date.parse(start) + fxSpan(dur) / 2).toISOString(), v: +(v.value * scale).toFixed(2), h: +(fxSpan(dur) / 3600000).toFixed(2) }; });
}
/* The grid's minimum-temperature layer: one figure for each night (7 pm to 9 am),
   kept with the time its span ends, its length in hours and whole degrees F.
   Until the office revises the forecast the first span is last night's, whole.
   After a revision it is cut short to the last hours of the night. Whether a
   cut-short span's figure is still the whole night's low, or only the lowest
   of the hours left, has not been shown: on 2026-11-16 the figure sat a degree
   or two under the hourly temperatures on whole and cut-short spans alike, so
   that comparison settles nothing. fxNightBefore therefore trusts a whole span
   and reads a cut-short one only when nothing better is saved. At worst a
   cut-short figure reads a few degrees warm, on a night whose coldest hours
   came early; within one issue of the forecast it cannot read colder than
   the night's low. A layer in any unit but Celsius is left out. */
function fxGridLows(g) {
  const layer = g && g.properties && g.properties.minTemperature;
  if (!layer || !/degC$/.test(layer.uom || '')) return [];
  return (layer.values || []).filter(v => v.value != null).map(v => { const [start, dur] = v.validTime.split('/'); return { e: new Date(Date.parse(start) + fxSpan(dur)).toISOString(), v: Math.round(v.value * 9 / 5 + 32), h: +(fxSpan(dur) / 3600000).toFixed(2) }; });
}
/* The forecast low of the night that ends on the morning of the local day
   `key`: the low the deer woke up to. The hard-freeze factor reads this and
   never the night that follows the hunting day; why is in
   research/2026-11-13_hard-freeze-night-evidence.md (no study tested weather
   after the day, and a freeze after the hunt cannot have moved deer during it).
   In order: the forecast's night period whose end falls on that morning (every
   later day has one; today has one before 6 am, the Overnight period, and in a
   forecast saved the evening before). Then, for today only: the grid's span
   that ended this morning when it is still the whole night's (12 hours or
   more); the figure this phone saved earlier for this morning (dawn, set in
   fxLoad, and dated so it is never shown on another day); and last the grid's
   span cut short, there until about mid-afternoon (see fxGridLows for what
   that figure may be). Null when none is there, and the factor then says
   nothing.
   The period is matched by its end time, never as "the row before, nightP":
   before 6 am today's nightP is the Overnight period, which would hand
   tomorrow's row this morning's low. */
function fxNightBefore(rec, key, today) {
  const p = (rec.periods || []).find(p => !p.day && p.t != null && p.e && fxDay(p.e) === key && fxHour(p.e) <= 12);
  if (p) return { lo: p.t, s: p.s };
  if (!today) return null;
  const g = (rec.lows || []).find(v => fxDay(v.e) === key && fxHour(v.e) <= 12);
  if (g && g.h >= 12) return { lo: g.v };
  if (rec.dawn && rec.dawn.key === key && rec.dawn.lo != null) return { lo: rec.dawn.lo };
  return g ? { lo: g.v } : null;
}
async function fxLoad(spot, force) {
  const key = fxKey(spot), have = fxRecord(key);
  if (have && !force && fxNow() - have.at < FX_TTL) return have;
  if (!navigator.onLine) return have;
  if (FX.loading && FX.loading.key === key && FX.loading.p) return FX.loading.p;
  const p = (async () => {
    let urls = have && have.urls && have.urls.f && have.urls.h ? have.urls : null;
    const reused = !!urls;
    const points = async () => {
      const P = (await fxJson(`https://api.weather.gov/points/${spot.lat.toFixed(2)},${spot.lon.toFixed(2)}`)).properties;
      const near = P.relativeLocation && P.relativeLocation.properties;
      urls = { f: P.forecast, h: P.forecastHourly, g: P.forecastGridData, office: P.gridId, near: near ? near.city + ', ' + near.state : '' };
    };
    const week = () => Promise.all([fxJson(urls.f), fxJson(urls.h), urls.g ? fxJson(urls.g).catch(() => null) : null]);
    if (!urls) await points();
    let f, h, g;
    try { [f, h, g] = await week(); }
    catch (e) { if (!reused || e.status !== 404) throw e; await points(); [f, h, g] = await week(); }   // the stored grid URLs went stale
    const pop = p => p.probabilityOfPrecipitation && p.probabilityOfPrecipitation.value != null ? p.probabilityOfPrecipitation.value : null;
    const rec = {
      at: fxNow(), urls, issued: f.properties.updateTime || f.properties.generatedAt || null,
      elev: g && g.properties.elevation && g.properties.elevation.value != null ? Math.round(g.properties.elevation.value * 3.28084) : null,
      periods: f.properties.periods.map(p => ({ s: p.startTime, e: p.endTime, day: !!p.isDaytime, n: p.name, t: p.temperature, w: p.windSpeed, d: p.windDirection, sf: p.shortForecast, df: p.detailedForecast, pop: pop(p) })),
      hourly: h.properties.periods.slice(0, 170).map(p => ({ s: p.startTime, t: p.temperature, w: p.windSpeed, d: p.windDirection, sf: p.shortForecast, pop: pop(p) })),
      gust: fxGrid(g, 'windGust', 0.621371), snow: fxGrid(g, 'snowfallAmount', 1 / 25.4), qpf: fxGrid(g, 'quantitativePrecipitation', 1 / 25.4),
      lows: fxGridLows(g)
    };
    /* This morning's low as the forecast this one replaces had it, kept with its date so it can
       still be shown once the weather service no longer sends it. Carried only from a forecast
       fetched in the last 36 hours: an older one is too stale to stand for last night. */
    const today = fxDay(fxNow()), kept = have && fxNow() - have.at < FX_CARRY ? fxNightBefore(have, today, true) : null;
    rec.dawn = kept ? { key: today, lo: kept.lo } : null;
    FX.cache[key] = rec; FX.error = null; fxStore(key, rec);
    return rec;
  })();
  FX.loading = { key, p };
  p.then(() => { if (FX.loading && FX.loading.p === p) FX.loading = null; },
    e => { if (FX.loading && FX.loading.p === p) FX.loading = null; FX.error = { key, msg: String(e && e.message || e) }; });
  return p;
}

/* ------------------------------------------------------------ sun and moon -- */
const FX_PHASES = [[0.03, 'New'], [0.22, 'Waxing crescent'], [0.28, 'First quarter'], [0.47, 'Waxing gibbous'], [0.53, 'Full'], [0.72, 'Waning gibbous'], [0.78, 'Last quarter'], [0.97, 'Waning crescent'], [2, 'New']];
/* Moonrise and moonset by scanning the moon's altitude across the local day
   (midnight to the next midnight, so a 23- or 25-hour day is covered) every
   ten minutes and bisecting each crossing. SunCalc's own getMoonTimes misses a
   rise on some days because it scans the UTC day, which starts at 6 pm here
   (Cache on 2026-10-26, Salt Lake City on the 25th), and the sheet would print
   a dash for a moon that plainly rises that evening. The
   horizon is SunCalc's own moonHeight: the apparent altitude it reports (in
   degrees, refraction and parallax included) plus the moon's semidiameter and
   its 0.09-degree allowance, crossing zero. */
function fxMoonTimes(day, lat, lon) {
  const start = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
  const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
  const up = t => { const p = SUN.getMoonPosition(new Date(t), lat, lon); return p.altitude + 0.2725 * Math.asin(6371 / p.distance) * 180 / Math.PI + 0.09; };
  let rise = null, set = null, prev = up(start), anyUp = prev > 0, anyDown = prev <= 0;
  for (let t = start + 600000; t <= end; t += 600000) {
    const cur = up(t);
    if ((prev <= 0) !== (cur <= 0)) {
      let lo = t - 600000, hi = t;
      for (let k = 0; k < 10; k++) { const mid = (lo + hi) / 2; if ((up(mid) <= 0) === (prev <= 0)) lo = mid; else hi = mid; }
      const at = new Date(Math.round((lo + hi) / 2 / 60000) * 60000);
      if (cur > 0) { if (!rise) rise = at; } else if (!set) set = at;
    }
    if (cur > 0) anyUp = true; else anyDown = true;
    prev = cur;
  }
  return { rise, set, alwaysUp: !rise && !set && anyUp && !anyDown, alwaysDown: !rise && !set && anyDown && !anyUp };
}
function fxMoon(day, lat, lon) {
  if (!SUN || !SUN.getMoonPosition || !SUN.getMoonIllumination) return null;
  const noon = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12);
  const ill = SUN.getMoonIllumination(noon), t = fxMoonTimes(day, lat, lon);
  return { name: FX_PHASES.find(([lim]) => ill.phase < lim)[1], frac: Math.round(ill.fraction * 100), rise: t.rise, set: t.set, up: t.alwaysUp, down: t.alwaysDown };
}

/* ------------------------------------------------------------------ days ---- */
/* The day's wind for the tile and the row: the strongest hourly wind inside
   legal light (the hours that overlap the start and the big-game end for that
   day and spot) with the direction of that same hour, so the speed and the
   direction always belong together. Until v47 it was the strongest hour of the
   whole calendar day beside the daytime period's direction, and a midnight
   wind could sit beside an afternoon direction (the Zion unit on 2026-11-04:
   12 mph from an east wind at midnight, shown as WNW; the weather service's
   daytime figure was 7). Where several hours tie for the peak, the one whose
   direction is nearest the daytime period's on the compass is taken (the
   earliest of equals), so the label agrees with the weather service's as far
   as a peak hour allows: the Kamas unit on 2026-11-14 tied at 8 mph, from the
   SE at dawn and the WNW in the afternoon, beside a period that said NW. It is
   still a peak hour's own direction, so it can differ from the period's label,
   which is the weather service's summary of the whole day. When the hourly rows do not reach the end
   of legal light (the seventh day, today after dark, no sun times) the wind
   and direction are a period's own, taken together: the daytime period's,
   then the night period's. A peak of 0 shows as no figure, as it always has. */
const FX_COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const fxTurn = (a, b) => { const i = FX_COMPASS.indexOf(a), j = FX_COMPASS.indexOf(b); if (i < 0 || j < 0) return a === b ? 0 : 99; const d = Math.abs(i - j); return Math.min(d, 16 - d); };   // compass points between two directions
function fxWind(hours, L, dayP, nightP) {
  const H = 3600000, rows = (hours || []).map(h => ({ t: Date.parse(h.s), v: fxMph(h.w), d: h.d || '' })).filter(r => r.v != null && isFinite(r.t));
  const peak = list => {
    const top = Math.max(...list.map(r => r.v)), at = list.filter(r => r.v === top);
    let best = at[0];
    if (dayP && dayP.d) for (const r of at) if (fxTurn(r.d, dayP.d) < fxTurn(best.d, dayP.d)) best = r;
    return { wind: top || null, dir: best.d };
  };
  if (L) {
    const lit = rows.filter(r => r.t + H > L.start.getTime() && r.t < L.late.getTime());
    if (lit.some(r => r.t + H >= L.late.getTime())) return peak(lit);
  }
  for (const p of [dayP, nightP]) if (p && fxMph(p.w) != null) return { wind: fxMph(p.w) || null, dir: p.d || '' };
  return rows.length ? peak(rows) : { wind: null, dir: '' };
}
/* The day's gust for the tile and the Wind factor: the largest gust value
   whose span overlaps legal light (the same start and big-game end the wind
   uses). The weather service gives the gust as a run of values, each good for
   a span of hours: three or six as issued, and nine, twelve or more where it
   has merged neighbouring hours that share a value. A value is the forecast
   for every hour of its span, so it counts when any of that span is legal
   light, however long the span is; a value wholly in the dark never counts.
   Until v48 the figure was the largest gust of the whole calendar day, so a
   midnight gust could sit beside a daylight wind, and the Wind factor could
   name it. The calendar-day figure still stands when there is nothing
   better: no sun times, no value that overlaps legal light, or a week stored
   before v48, whose values carry no span. Today's figure is the day's, hours
   already past included. */
function fxGust(list, key, L) {
  const all = Math.max(0, ...(list || []).filter(v => fxDay(v.s) === key).map(v => v.v));
  if (!L) return all;
  const H = 3600000, from = L.start.getTime(), to = L.late.getTime();
  const lit = (list || []).filter(v => v.h > 0).filter(v => { const mid = Date.parse(v.s), half = v.h * H / 2; return Math.min(mid + half, to) > Math.max(mid - half, from); });
  return lit.length ? Math.max(0, ...lit.map(v => v.v)) : all;
}
/* Seven local days from today. The 12-hour periods carry the forecaster's
   words and the high and low; the hourly rows feed the dawn and dusk tables,
   the best-window call and the daylight wind; the grid layers add gusts and
   snow.

   The chance of precipitation is kept three ways. dpop and npop are the day
   and the night apart, as the weather service files them: its daytime period,
   and the night period that starts that evening. The Overnight period the
   weather service sends before 6 am covers the hours before dawn and is left
   out, as the hours before dawn are on every other day: at 4 am a wet
   Overnight must not read as a wet night to come. Hourly rows stand in only
   when a period is missing: 6 am to 6 pm for the day, 6 pm to midnight for
   the night.
   The tile and the row print those two, so tonight's chance is never shown as
   today's (the Kamas unit on 2026-11-03 read 24% with a dry day). pop is still
   the largest figure on the calendar day; the factors read it and it is
   unchanged. nlabel is "tonight" only for today's row when its evening period
   is the one the weather service names Tonight.

   Before 6 am the weather service sends an Overnight period dated today as
   well as the night to come. nightP is the first night period dated today,
   so until 6 am it is the Overnight one and today's Low reads this morning's
   low; after 6 am it reads tonight's. The Low tile keeps the weather
   service's pairing of a day with the night that follows it. early and
   evening hold the two periods apart: the night chance reads evening, and the
   day sheet prints the forecaster's words for early, the day and evening in
   the order they happen.

   The hard-freeze factor does not read lo. It reads dawn: the low of the
   night that ends on the morning of the row's day (fxNightBefore), with the
   words that name that night: "this morning" on today's row, "tonight" on
   tomorrow's, the weekday and "night" after that. Null when the forecast
   and the phone have no figure for that night. */
function fxDays(rec, spot, now) {
  const start = fxDay(new Date(now == null ? fxNow() : now).toISOString());
  const [y, m, d] = start.split('-').map(Number);
  const out = [];
  for (let i = 0; i < 7; i++) {
    const key = fxDay(new Date(Date.UTC(y, m - 1, d + i, 19)).toISOString());
    const [ky, km, kd] = key.split('-').map(Number), date = new Date(ky, km - 1, kd);
    /* The row's weekday and date are printed from an instant that is midday in Utah on that day.
       date is midnight on the phone's own clock: right for legalLight and the moon, which read its
       calendar numbers, but on a phone set east of Mountain time that instant is still the evening
       before in Utah, and every row printed a day early (Sunday, Nov 1 as "Saturday, Oct 31"). */
    const midday = new Date(Date.UTC(ky, km - 1, kd, 19));
    const dayP = rec.periods.find(p => p.day && fxDay(p.s) === key) || null;
    const early = rec.periods.find(p => !p.day && fxDay(p.s) === key && fxHour(p.s) < 12) || null;
    const evening = rec.periods.find(p => !p.day && fxDay(p.s) === key && fxHour(p.s) >= 12) || null;
    const nightP = early || evening;
    const hours = rec.hourly.filter(h => fxDay(h.s) === key);
    if (!dayP && !nightP && !hours.length) continue;
    const temps = hours.map(h => h.t).filter(t => t != null);
    const sum = list => +(list.filter(v => fxDay(v.s) === key).reduce((a, v) => a + v.v, 0)).toFixed(2);
    const light = typeof legalLight === 'function' ? legalLight(date, spot.lat, spot.lon) : null;
    const gust = fxGust(rec.gust, key, light);
    const wind = fxWind(hours, light, dayP, nightP);
    const most = list => list.length ? Math.max(...list.map(v => v || 0)) : null;
    const before = fxNightBefore(rec, key, i === 0);
    const clockHours = (from, to) => hours.filter(h => { const c = fxHour(h.s); return c >= from && c < to; }).map(h => h.pop);
    out.push({
      key, date, i, name: i === 0 ? 'Today' : fxWF.format(midday), label: fxLF.format(midday),
      hi: dayP ? dayP.t : (temps.length ? Math.max(...temps) : null),
      lo: nightP ? nightP.t : (temps.length ? Math.min(...temps) : null),
      dawn: before ? { lo: before.lo, when: i === 0 ? 'this morning' : i === 1 ? 'tonight' : fxWF.format(new Date(before.s)) + ' night' } : null,
      words: dayP ? dayP.sf : (nightP ? nightP.sf : (hours[0] ? hours[0].sf : '')),
      nwords: nightP ? nightP.sf : '',
      wind: wind.wind, dir: wind.dir,
      gust: gust ? Math.round(gust) : null,
      pop: Math.max(0, dayP && dayP.pop || 0, nightP && nightP.pop || 0, ...hours.map(h => h.pop || 0)),
      dpop: dayP ? dayP.pop || 0 : most(clockHours(6, 18)),
      npop: evening ? evening.pop || 0 : most(clockHours(18, 24)),
      nlabel: i === 0 && evening && evening.n === 'Tonight' ? 'tonight' : 'at night',
      snow: sum(rec.snow || []), rain: sum(rec.qpf || []),
      hours, dayP, nightP, early, evening, light,
      moon: fxMoon(date, spot.lat, spot.lon)
    });
  }
  return out;
}

/* ---------------------------------------------------------------- signal ---- */
/* Each factor: a direction (-2 to +2), a confidence word, and the reason a
   hunter would accept. The tier is the sum, in words. Moon is shown and not
   scored. The table behind this is research/2026-10-26_forecast-movement-
   evidence.md; the sheet "Why these factors" repeats it on the phone. */
/* Rut windows from the Utah DWR mule deer and elk management plans. The dates
   are strong; the daytime-movement effect near the peak is moderate (no Utah
   GPS study measures it). Mule deer peak mid-November; elk peak mid to late
   September, early September to early October around it. */
const FX_RUT = {
  deer: [['11-08', '11-22', 2, 'Mule deer rut, the Utah peak: near it, bucks tend and chase does by day and move more at midday than usual. Typical for the herd; no Utah GPS study measures the daytime change.'],
    ['11-01', '11-07', 1, 'Mule deer rut building: bucks start seeking out doe groups and move more by day. Typical for the herd, not a promise.'],
    ['11-23', '11-30', 1, 'Mule deer rut tailing off: some bucks still seeking does; after the rut they go quiet again.']],
  elk: [['09-12', '09-30', 2, 'Elk rut, the Utah peak: bulls bugle, gather cows and move by day. Typical for the herd; no Utah GPS study measures the daytime change.'],
    ['09-01', '09-11', 1, 'Early elk rut: bulls start gathering cows and move more by day. Typical for the herd, not a promise.'],
    ['10-01', '10-07', 1, 'Elk rut tailing off: bulls still with the cows, then they go quiet again.']]
};
/* Rifle seasons that opened in the last three days for this species, from
   seasons.json. The evidence is about rifle openers; the archery, muzzleloader
   and draw-only hunts bring far fewer hunters and are left out, as are the
   extended archery hunts that run for months. A season limited to named units
   counts only when the spot is in one of them; a spot with no unit (a town, a
   tapped point) never counts those. */
function fxOpeners(key, sp, units) {
  const S = typeof DB !== 'undefined' && DB && DB.seasons && DB.seasons.seasons || [];
  const names = units || [];
  const inUnit = list => names.some(n => list.some(u => n === u || n.startsWith(u + ',')));
  return S.filter(s => s.group === sp && /rifle/.test(s.id || '') && !/ext/.test(s.id || '') && s.start
    && key >= s.start && key <= fxDay(new Date(Date.parse(s.start + 'T19:00:00Z') + 2 * 86400000).toISOString())
    && (!s.units || inUnit(s.units)) && !(s.except && inUnit(s.except)));
}
/* Snow on the ground: the nearest SNOTEL gauge within 25 miles of the spot that
   was read in the last three days and shows ten inches or more, from
   data/ut/snow.json (the nightly refresh). A nearer, lower gauge with no snow
   does not hide it: the Kamas unit's centre sits 9 miles from Smith and
   Morehouse (7,640 ft) and 13 from Trial Lake (9,970 ft), and snow at Trial
   Lake is the snow that lies above Kamas; the sentence says the gauge's
   elevation and distance so the hunter can place it. Null when no gauge in
   range qualifies: four gauges cover four circles of Utah, so most spots see
   no snow factor. The threshold is Rittenhouse 2015's: a camera count of mule
   deer at one Wyoming underpass, whose models put the start near 10 in early
   in the season, in one of its two autumns. It is a mule deer figure, used for
   elk as a hunch (research/2026-11-16_snow-on-the-ground-evidence.md).
   Since v54 it scores from 1 October to 15 November only. From 16 November to
   15 December the same reading is shown at direction 0 and as weak for both
   species, the way wind and the moon are shown at direction 0: in Rittenhouse 2015's 2010
   autumn, the one where snow depth made the top model, the snow-by-day-of-
   season term is negative, so the link between deeper snow and more deer
   counted weakened as that autumn went on. Monteith 2011's Sierra Nevada does
   reached winter range on average on 28 October (yearly means 18 October to
   8 November); 15 November is a week past the latest of those and is this
   screen's own judgement, not a paper's figure. Hard freeze keeps the whole
   window; that choice is this screen's own. */
const FX_SNOW_MILES = 25, FX_SNOW_DAYS = 3, FX_SNOW_IN = 10, FX_SNOW_SCORED_TO = '11-15';
const FX_SNOW_LATE = "Shown, not scored after 15 November: a Wyoming count of mule deer at a highway underpass, in one of its two autumns, linked the start of the migration to about ten inches of snow early in the season, and the link between deeper snow and more deer counted weakened as that autumn went on. The cutoff date is this screen's own judgement, not a figure from a paper.";
function fxGauge(spot, now) {
  const list = typeof DB !== 'undefined' && DB && DB.snow && Array.isArray(DB.snow.stations) ? DB.snow.stations : [];
  if (!spot || !isFinite(spot.lat) || !isFinite(spot.lon) || typeof miles !== 'function') return null;
  const today = fxDay(new Date(now == null ? fxNow() : now).toISOString());
  let best = null;
  for (const g of list) {
    if (!g || !isFinite(g.lat) || !isFinite(g.lon) || !isFinite(g.depth_in) || !/^\d{4}-\d{2}-\d{2}$/.test(String(g.date || ''))) continue;
    const age = (Date.parse(today + 'T12:00:00Z') - Date.parse(g.date + 'T12:00:00Z')) / 86400000;
    if (!isFinite(age) || age > FX_SNOW_DAYS || g.depth_in < FX_SNOW_IN) continue;
    const dist = miles(spot.lat, spot.lon, g.lat, g.lon);
    if (dist > FX_SNOW_MILES) continue;
    if (!best || dist < best.dist) best = { g, dist };
  }
  return best;
}
/* Each factor: a direction (-2 to +2), a confidence word, and the reason a
   hunter would accept, worded from research/2026-10-26_forecast-movement-
   evidence.md and no stronger than it. The tier is the sum, in words. Wind,
   the moon, snow in the forecast and, after 15 November, snow on the ground
   are shown and not scored. The spot is for
   the gauge distance; it falls back to the screen's spot. */
function fxSignal(days, i, species, now, units, spot) {
  const d = days[i], prev = days[i - 1] || null, prev2 = days[i - 2] || null, F = [], place = spot || fxSpot();
  const sp = species === 'elk' ? 'elk' : 'deer', who = sp === 'elk' ? 'Elk' : 'Deer';
  const push = (k, dir, conf, why) => F.push({ k, dir, conf, why });
  const mmdd = d.key.slice(5), migration = mmdd >= '10-01' && mmdd <= '12-15';
  const here = units || (FX.spot && FX.spot.units) || [];
  for (const [a, b, w, why] of FX_RUT[sp]) if (mmdd >= a && mmdd <= b) { push('Rut', w, 'moderate', why); break; }
  const opened = fxOpeners(d.key, sp, here);
  if (opened.length) {
    const s = opened[0], when = s.start === d.key ? 'today' : fxLF.format(new Date(s.start + 'T12:00:00-07:00'));
    push('Opening days', -1, sp === 'elk' ? 'strong' : 'moderate', sp === 'elk'
      ? `${s.name} opened ${when}. When the rifle hunt opens, many elk move onto private land or into thick cover away from roads; Utah counted 10 to 15% of a herd shifting in the first days. Hunt away from the roads.`
      : `${s.name} opened ${when}. In Wyoming, bucks moved farther from roads once the rifle season opened. Hunt away from the roads.`);
  }
  /* The night that ends on the morning of this day, not the Low tile's night (fxNightBefore). The
     sentence names the night so it cannot be read against the tile. Worded from
     research/2026-11-13_hard-freeze-night-evidence.md. */
  if (sp === 'deer' && migration && d.dawn && d.dawn.lo != null && d.dawn.lo <= 28) push('Hard freeze', 1, 'moderate', `Forecast low of ${d.dawn.lo}° ${d.dawn.when}. Hard freezes are one of the cues that start mule deer drifting off the high country: a Wyoming count of deer at a highway underpass, in one of its two autumns, linked the start to daily lows of about 32° down to 23°, and in Montana, GPS-collared does were more likely to start down the colder the daily low.`);
  const near = migration ? fxGauge(place, now) : null;
  if (near) {
    const far = Math.round(near.dist), away = far < 1 ? 'under a mile away' : far === 1 ? '1 mile away' : far + ' miles away';
    /* One sentence and one confidence word per species, worded from
       research/2026-11-16_snow-on-the-ground-evidence.md and no stronger than it: the depth is a
       mule deer figure from one camera count, and for elk only a study's summary was read. */
    const at = `About ${Math.round(near.g.depth_in)} inches of snow on the ground at ${near.g.name} (${isFinite(near.g.elev_ft) ? Number(near.g.elev_ft).toLocaleString('en-US') + ' ft, ' : ''}${away}). `;
    /* After 15 November the reading is shown with its own reason and adds nothing to the score. */
    if (mmdd > FX_SNOW_SCORED_TO) push('Snow on the ground', 0, 'weak', at + FX_SNOW_LATE);
    else push('Snow on the ground', 1, sp === 'elk' ? 'weak' : 'moderate', at + (sp === 'elk'
      ? 'Around Yellowstone, a study that tracked 414 elk tied when they left summer range to snow building up and to hunting. Ten inches is a mule deer figure, used here for elk as a hunch.'
      : "Snow building up, together with cold, is one of the cues that start mule deer down from summer range: radio-collared does in California's Sierra Nevada were more likely to come down the deeper the snow and the colder the weather, and a Wyoming count of deer at a highway underpass, in one of its two autumns, linked the start to about ten inches of snow early in the season."));
  }
  if (d.snow >= 1) push('Snow in the forecast', 0, 'weak', `About ${d.snow < 2 ? d.snow.toFixed(1) : Math.round(d.snow)}" forecast: fresh tracks. Guides say a heavy, windy storm keeps animals bedded until it eases; we found no study that measured it. Shown, not scored: what this screen scores is snow already on the ground, ten inches or more at a SNOTEL gauge within 25 miles, 1 October to 15 November.`);
  if (prev && d.hi != null && prev.hi != null) {
    const drop = prev.hi - d.hi;
    if (drop >= 10) push('Cold front', 1, 'weak', `The high falls ${drop}° from ${prev.name}. Hunters report more daylight movement after a cold snap; we found no mule deer or elk study that measured it, so treat it as a hunch.`);
    else if (d.hi - prev.hi >= 8) push('Warm-up', -1, 'weak', `${d.hi - prev.hi}° warmer than ${prev.name}. Hunters report animals bedding earlier on a warm-up; we found no mule deer or elk study that measured it.`);
  }
  if (prev && prev2 && prev.hi != null && prev2.hi != null && d.hi != null && prev2.hi - prev.hi >= 10 && d.pop < 30 && d.hi - prev.hi <= 5)
    push('Clearing after the storm', 1, 'weak', "The first calm, cold day after a storm: an elk guide's rule of thumb that animals get up to feed after sitting it out. We found no study.");
  if (d.hi != null && d.hi >= 80) push('Heat', -2, 'moderate', `High of ${d.hi}°: on hot days animals bed in shade through the middle of the day; expect movement at first and last light only. No mule deer or elk study gives a temperature; 70° is a guide's figure.`);
  else if (d.hi != null && d.hi >= 70) push('Warm day', -1, 'moderate', `High of ${d.hi}°: animals bed in shade through the middle of the day; first and last light. No mule deer or elk study gives a temperature; 70° is a guide's figure.`);
  if (d.snow < 1 && d.pop >= 70 && /rain|showers|thunder|snow/i.test(d.words)) push('Steady precipitation', -1, 'weak', "Heavy weather keeps animals bedded until it eases; light rain or snow changes little. An elk guide's rule of thumb; we found no study.");
  const w = Math.max(d.wind || 0, d.gust || 0);
  if (w >= 18) push('Wind', 0, 'contested', `Wind to ${w} mph: studies on deer disagree about wind and movement, so it is shown for your stalk and scent, not as a reason ${sp} will or will not move. Shown, not scored.`);
  if (d.moon && d.moon.name === 'Full') push('Full moon', 0, 'weak', "A bright night. Hunters report slower mornings; a GPS study of 48 whitetail bucks found no effect of the moon's phase or position, and there is no mule deer or elk moon study. Shown, not scored.");
  const score = F.reduce((s, f) => s + f.dir, 0);
  const tier = score >= 3 ? 'Strong' : score >= 1 ? 'Good' : score >= -1 ? 'Fair' : 'Slow';
  let when = 'dawn', why = `First light: ${sp} feed and travel at the edges of the day and rest through the middle, and the morning is the colder, stiller one.`;
  const at = h => (d.hours || []).find(x => fxHour(x.s) === h), am = at(8), pm = at(16);
  if (am && pm) {
    if (pm.t != null && am.t != null && pm.t <= am.t - 6) { when = 'dusk'; why = `The front arrives during the day: by ${clock(new Date(pm.s))} it is ${am.t - pm.t}° colder than mid-morning.`; }
    else if ((am.pop || 0) >= 60 && (pm.pop || 0) < 30) { when = 'dusk'; why = 'The morning precipitation clears by afternoon; animals get up to feed as it does.'; }
    else if ((fxMph(am.w) || 0) >= 18 && (fxMph(pm.w) || 0) < 10) { when = 'dusk'; why = 'The wind lies down in the afternoon: a quieter stalk, and better hearing both ways.'; }
  }
  const L = d.light, t = now == null ? fxNow() : now, next = days[i + 1];
  let label = when === 'dawn' ? 'First light' : 'Last light', window = L ? (when === 'dawn' ? 'from about ' + clock(L.start) : 'until about ' + clock(L.late)) : '';
  if (i === 0 && L && t > L.late.getTime()) { when = 'next'; label = 'First light tomorrow'; window = next && next.light ? 'from about ' + clock(next.light.start) : ''; why = 'Today is done. The next move is the first hour of light.'; }
  else if (i === 0 && L && t > L.sunrise.getTime() + 2 * 3600000) { when = 'dusk'; label = 'Last light'; window = 'until about ' + clock(L.late); why = 'First light has passed. Last light is the next move.'; }
  return { tier, score, factors: F, best: { when, label, window, why }, who };
}

/* ---------------------------------------------------------------- screen ---- */
const fxDeg = t => t == null ? '--' : t + '&deg;';
const fxT = v => v ? clock(v) : '--';
/* The chance of precipitation on the tile: one figure when the day and the
   night agree, otherwise each with its word, and a lone figure always says
   which it is. In the week row a chance shows from 20%: the day's bare, the
   night's always labelled. */
const fxPop = d => d.dpop != null && d.npop != null ? (d.dpop === d.npop ? d.dpop + '%' : d.dpop + '% day<br>' + d.npop + '% night')
  : d.dpop != null ? d.dpop + '% day' : d.npop != null ? d.npop + '% night' : '--';
function fxPopBit(d) {
  const day = d.dpop != null && d.dpop >= 20, night = d.npop != null && d.npop >= 20;
  if (day && night) return d.dpop === d.npop ? `precip ${d.dpop}%` : `precip ${d.dpop}%, ${d.npop}% ${d.nlabel}`;
  return day ? `precip ${d.dpop}%` : night ? `precip ${d.npop}% ${d.nlabel}` : '';
}
function fxStats(d) {
  return `<div class="stats fxs">
    <div class="stat"><div class="k">High</div><div class="v">${fxDeg(d.hi)}</div></div>
    <div class="stat"><div class="k">Low</div><div class="v">${fxDeg(d.lo)}</div></div>
    <div class="stat"><div class="k">Wind</div><div class="v">${d.wind != null ? esc(d.dir || '') + ' ' + d.wind + ' mph' : '--'}</div></div>
    <div class="stat"><div class="k">Gusts</div><div class="v">${d.gust ? d.gust + ' mph' : '--'}</div></div>
    <div class="stat"><div class="k">Precip</div><div class="v">${fxPop(d)}</div></div>
    <div class="stat"><div class="k">Snow</div><div class="v">${d.snow >= 0.1 ? d.snow.toFixed(1) + ' in' : '--'}</div></div>
  </div>`;
}
function fxLightStats(d) {
  const L = d.light;
  if (!L) return '';
  return `<div class="stats">
    <div class="stat"><div class="k">Start (all)</div><div class="v">${clock(L.start)}</div></div>
    <div class="stat"><div class="k">Sunrise</div><div class="v">${clock(L.sunrise)}</div></div>
    <div class="stat"><div class="k">Sunset</div><div class="v">${clock(L.sunset)}</div></div>
    <div class="stat"><div class="k">Upland, big game</div><div class="v">${clock(L.late)}</div></div>
  </div>`;
}
function fxMoonStats(d) {
  const M = d.moon;
  if (!M) return '';
  return `<div class="stats">
    <div class="stat"><div class="k">Moon</div><div class="v" style="font-size:12px">${esc(M.name)} ${M.frac}%</div></div>
    <div class="stat"><div class="k">Moonrise</div><div class="v">${M.up ? 'up all day' : fxT(M.rise)}</div></div>
    <div class="stat"><div class="k">Moonset</div><div class="v">${M.down ? 'down all day' : fxT(M.set)}</div></div>
  </div>`;
}
const fxLightNote = spot => `<p class="fine">Start is 30 minutes before sunrise; waterfowl ends at sunset, upland, turkey and big game 30 minutes after; on WMAs, state land beside the Great Salt Lake and federal refuges everything ends at sunset. Computed for ${spot.kind === 'unit' ? 'the centre of ' + esc(spot.label) : esc(spot.label)} and rounded to the safe side; an estimate. The guidebook table shifts a few minutes by county and is the legal one.</p>`;
function fxFactors(sig) {
  if (!sig.factors.length) return `<p class="fine" style="padding:8px 16px 0">Nothing in this day's forecast pushes ${sig.who.toLowerCase()} either way: an ordinary day, first and last light.</p>`;
  const mark = f => f.dir > 0 ? '+' : f.dir < 0 ? '&minus;' : '~';
  return `<dl class="f">${sig.factors.map(f => `<dt>${mark(f)} ${esc(f.k)} &middot; ${esc(f.conf)}</dt><dd>${esc(f.why)}</dd>`).join('')}</dl>`;
}
function fxRow(d, sig) {
  const bits = [d.words, d.wind != null ? `${d.dir || ''} ${d.wind} mph`.trim() : '', fxPopBit(d)].filter(Boolean);
  return `<button class="row" data-fx="day:${d.i}" style="--g:${FX_TIER[sig.tier]}"><span class="pill"></span>
    <span><span class="t">${esc(d.name)}${d.i === 0 ? '' : ' ' + esc(d.label.replace(/^\w+,?\s+/, ''))} &middot; ${esc(sig.tier)}</span><span class="s">${bits.map(esc).join(' &middot; ')}</span></span>
    <span class="v">${fxDeg(d.hi)}<small>${fxDeg(d.lo)}</small></span></button>`;
}
function fxSourceLine(rec, spot) {
  const U = rec.urls || {};
  const where = [U.near ? 'grid cell near ' + esc(U.near) : '', rec.elev != null ? 'at ' + Number(rec.elev).toLocaleString('en-US') + ' ft' : ''].filter(Boolean).join(' ');
  const when = v => { const t = new Date(v); return (fxDay(t.toISOString()) === fxDay(new Date(fxNow()).toISOString()) ? '' : fxLF.format(t) + ' ') + clock(t); };
  /* The spot goes to the weather service rounded to two decimals (about a kilometre, as the Privacy
     page promises), and the rounded point can fall in the grid cell next to the spot's own, at
     another elevation: the Zion unit's centre is in a 5,971 ft cell and its rounded point in a
     6,982 ft one that read 3 to 5 degrees colder on 2026-11-03. Nothing more precise is sent; the
     line says whose forecast this is instead. */
  const cell = `The forecast is for ${U.near ? 'that' : 'a'} grid cell${rec.elev != null ? ' at that elevation' : ''}, not the exact spot, and may differ from it.`;
  return `Forecast: National Weather Service${U.office ? ', ' + esc(U.office) + ' office' : ''}${where ? ', ' + where : ''}${rec.issued ? ', issued ' + when(rec.issued) : ''}; fetched ${when(rec.at)}. ${cell} Sun and moon computed on this phone for ${spot.lat.toFixed(3)}, ${spot.lon.toFixed(3)}.`;
}
function vForecast() {
  const spot = fxSpot(), key = fxKey(spot), rec = fxRecord(key), now = fxNow();
  const busy = FX.loading && (FX.loading.key === key || FX.loading.key === 'gps');
  if ((!rec || now - rec.at > FX_TTL) && navigator.onLine && !busy && !(FX.error && FX.error.key === key))
    fxLoad(spot).then(() => { if (tab === 'forecast') render(); }, () => { if (tab === 'forecast') render(); });
  let h = `<div class="acts" style="padding:12px 0 0">
    <button class="btn ghost" data-fx="gps">Where I am</button>
    <button class="btn ghost" data-fx="town">Home: ${esc(((typeof anchorById === 'function' && typeof anchorId === 'function' && anchorById(anchorId())) || { label: 'Salt Lake City' }).label)}</button>
    <button class="btn ghost" data-gofind="1">A hunt unit</button></div>
    <div class="drawctl" style="margin:12px 0 0"><span class="note">Reading the week for</span><div class="seg small" role="group" aria-label="Species">
      <button data-fxsp="deer" aria-pressed="${FX.species === 'deer'}">Mule deer</button><button data-fxsp="elk" aria-pressed="${FX.species === 'elk'}">Elk</button></div></div>`;
  if (!rec) {
    const msg = busy ? (FX.loading.key === 'gps' ? 'Getting a GPS fix.' : 'Fetching the week from the National Weather Service.')
      : FX.error && (FX.error.key === key || FX.error.key === 'gps') ? esc(FX.error.msg) + (FX.error.key === key ? ' <button class="btn ghost" data-fx="refresh" style="padding:4px 10px;font-size:12px">Try again</button>' : '')
      : !navigator.onLine ? 'No signal, and no forecast for this spot saved on the phone yet. Open this once with signal; after that the last week fetched stays here.'
      : 'Fetching the week.';
    return h + `<div class="sec-title">${esc(spot.label)}</div><div class="card"><p class="empty">${msg}</p></div>`;
  }
  const days = fxDays(rec, spot, now), sigs = days.map((d, i) => fxSignal(days, i, FX.species, now, undefined, spot));
  const t = days[0], s = sigs[0];
  if (!t) return h + `<div class="card"><p class="empty">The saved forecast has run out. ${navigator.onLine ? 'Fetching a new one.' : 'It refreshes when the phone finds signal.'}</p></div>`;
  const old = now - rec.at > FX_TTL;
  h += `<div class="hero"><div class="lab">${esc(spot.label)} &middot; ${esc(t.label)}${old ? ' &middot; fetched ' + esc(fxAgo(now - rec.at)) : ''}</div>
    <div class="big">${esc(s.tier)} day for ${esc(s.who.toLowerCase())}</div>
    <div class="sub">${esc(s.best.label)}${s.best.window ? ', ' + esc(s.best.window) + ' (estimate)' : ''}. ${esc((s.factors.find(f => f.dir) || {}).why || s.best.why)}</div></div>`;
  if (FX.error && FX.error.key === 'gps') h += `<div class="warnbox">${esc(FX.error.msg)}</div>`;
  if (!navigator.onLine) h += `<div class="warnbox">No signal: this is the forecast fetched ${esc(fxAgo(now - rec.at))} ago. Sun and moon are current.</div>`;
  else if (FX.error && FX.error.key === key) h += `<div class="warnbox">Could not refresh: ${esc(FX.error.msg)}. Showing the forecast fetched ${esc(fxAgo(now - rec.at))} ago. <button class="btn ghost" data-fx="refresh" style="padding:4px 10px;font-size:12px">Try again</button></div>`;
  h += `<div class="sec-title">Today</div><div class="card">${fxStats(t)}${fxFactors(s)}<div class="acts" style="padding:10px 14px 12px"><button class="btn ghost" data-fx="day:0">Hour by hour, first and last light</button></div></div>`;
  h += `<div class="sec-title">Legal light today &middot; estimate</div><div class="card">${fxLightStats(t)}${fxLightNote(spot)}</div>`;
  if (t.moon) h += `<div class="sec-title">Moon</div><div class="card">${fxMoonStats(t)}<p class="fine">Phase and times for this spot. Shown because hunters ask; the studies that tracked deer found little change in movement with the moon, so it is not scored.</p></div>`;
  h += `<div class="sec-title">This week</div><div class="card">${days.map((d, i) => fxRow(d, sigs[i])).join('')}</div>`;
  h += `<p class="fine" style="padding:14px 0 0">${fxSourceLine(rec, spot)} The movement read is Ranger Hawk's own, from published research on mule deer and elk: a reason to get up, not a promise. <button class="btn ghost" data-fx="why" style="padding:4px 10px;font-size:12px;margin-top:8px">Why these factors</button></p>`;
  /* The paid-link slot, if a link is ever filled in: last on the screen, after the source line
     and the Why button, never inside a factor row or beside the legal-light card (the money
     research of 2026-10-26, section 1 and gate 7). site.js draws it marked Paid link. */
  if (typeof paidLink === 'function') { const pl = paidLink('forecast'); if (pl) h += `<div class="fx-paid">${pl}</div>`; }
  return h;
}
function fxAgo(ms) {
  const m = Math.round(ms / 60000);
  return m < 60 ? m + ' min' : m < 36 * 60 ? Math.round(m / 60) + ' h' : Math.round(m / 1440) + ' days';
}
function fxHours(d, from, to) {
  const rows = (d.hours || []).filter(h => { const t = new Date(h.s).getTime(); return t >= from && t <= to; });
  if (!rows.length) return `<p class="fine" style="padding:6px 16px 0">${to < fxNow() ? 'This window has passed.' : 'The hourly forecast does not reach this window yet.'}</p>`;
  return `<table class="flim">${rows.map(h => `<tr><td class="mono">${clock(new Date(h.s))}</td><td>${esc(h.sf)}</td><td>${fxDeg(h.t)} &middot; ${esc(h.d || '')} ${esc(h.w || '')}${h.pop ? ' &middot; ' + h.pop + '%' : ''}</td></tr>`).join('')}</table>`;
}
function fxSheetDay(i) {
  const spot = fxSpot(), rec = fxRecord(fxKey(spot));
  if (!rec) return '';
  const days = fxDays(rec, spot), d = days[i];
  if (!d) return '';
  const s = fxSignal(days, i, FX.species, undefined, undefined, spot), L = d.light, H = 3600000;
  let h = `<h3>${esc(d.i === 0 ? 'Today, ' + d.label : d.name + ', ' + d.label.replace(/^\w+,?\s+/, ''))}</h3>
    <p class="where">${esc(s.tier)} day for ${esc(s.who.toLowerCase())} &middot; ${esc(spot.label)}</p>${fxStats(d)}
    <div class="sec-title" style="padding:0 16px">Best window</div><p class="fine" style="padding:4px 16px 0"><b>${esc(s.best.label)}${s.best.window ? ', ' + esc(s.best.window) + ' (estimate)' : ''}.</b> ${esc(s.best.why)}</p>
    <div class="sec-title" style="padding:0 16px">What moves ${esc(s.who.toLowerCase())} this day</div>${fxFactors(s)}`;
  if (L) h += `<div class="sec-title" style="padding:0 16px">Legal light &middot; estimate</div>${fxLightStats(d)}${fxLightNote(spot)}
    <div class="sec-title" style="padding:0 16px">First light, hour by hour</div>${fxHours(d, L.start.getTime() - H, L.sunrise.getTime() + 3 * H)}
    <div class="sec-title" style="padding:0 16px">Last light</div>${fxHours(d, L.sunset.getTime() - 3 * H, L.late.getTime() + H)}`;
  if (d.moon) h += `<div class="sec-title" style="padding:0 16px">Moon</div>${fxMoonStats(d)}`;
  /* In the order they happen: before 6 am the weather service's Overnight period comes first, then the day, then the night to come. */
  const said = [d.early, d.dayP, d.evening].filter(Boolean);
  if (said.length) h += `<div class="sec-title" style="padding:0 16px">In the forecaster's words</div>
    ${said.map(p => `<p class="fine" style="padding:4px 16px 0"><b>${esc(p.n)}.</b> ${esc(p.df)}</p>`).join('')}`;
  h += `<p class="fine" style="padding:12px 16px 0">${fxSourceLine(rec, spot)}</p>`;
  return h;
}
function fxSheetWhy() {
  return `<h3>Why these factors</h3><p class="where">What the research says moves mule deer and elk, and how sure it is.</p>
    <dl class="f">
      <dt>First and last light &middot; strong</dt><dd>Elk and mule deer feed and travel at the edges of the day and rest through the middle (Oregon GPS); whitetail work puts the peaks within about two hours of sunrise and sunset. That is the frame for every day here. No study gives it in minutes, so neither does this.</dd>
      <dt>Rut &middot; dates strong, daytime effect moderate</dt><dd>The Utah DWR management plans put the mule deer rut peak in mid-November and the elk rut peak in mid to late September. Near the peak, bucks tend and chase does and bulls gather cows, and both move more by day; after the rut they go quiet. No Utah GPS study measures the daytime change. Scored +2 at the peak, +1 on the shoulders.</dd>
      <dt>Opening days &middot; strong for elk, moderate for deer</dt><dd>When the rifle hunt opens, many elk move onto private land or into thick cover away from roads; Utah counted 10 to 15% of a herd shifting. In Wyoming, mule deer bucks moved farther from roads once the rifle season opened. Scored &minus;1 on a rifle opener and the two days after, for the seasons in this app that cover the spot's unit.</dd>
      <dt>Hard freeze &middot; moderate, mule deer</dt><dd>Hard freezes are one of the cues that start mule deer drifting off the high country. A Wyoming count of deer at a highway underpass, in one of its two autumns, linked the start to daily lows of about 32 down to 23 degrees; in Montana, GPS-collared does were more likely to start down the colder the daily low. Both studied the autumn migration, not how much deer move on a given hunting day. Scored +1 for deer when the forecast low for the night before the hunting day is 28 degrees or colder, October to mid-December; 28 is this screen's own line inside the Wyoming range. Today's row reads this morning's low and says nothing when neither the forecast nor the phone still has it. Not scored for elk: we found no elk study that puts a temperature on it.</dd>
      <dt>Snow on the ground &middot; moderate for mule deer, weak for elk; weak for both after 15 November</dt><dd>Snow building up, together with cold, is one of the cues that start mule deer down to winter range. Radio-collared does in California's Sierra Nevada were more likely to come down the deeper the snow and the colder the weather. A Wyoming count of deer at a highway underpass, in one of its two autumns, counted more deer on days of deeper snow and linked the start to about ten inches early in the season. In Montana, GPS-collared does started down with cold nights and wet weeks, and snow on the ground was not among the cues that study kept. For elk the evidence is thinner: around Yellowstone, a study that tracked 414 elk tied when they left summer range to snow building up and to hunting (we have read only its summary). All of these studied the autumn migration, not how much animals move on a given hunting day, and none is from Utah. Scored +1 for both species from 1 October to 15 November when a SNOTEL gauge within 25 miles, read in the last three days, shows ten inches or more; ten inches is the Wyoming count's figure, used for elk as a hunch. From 16 November to 15 December the same reading is shown and not scored: in the Wyoming count's autumn that linked snow to the start, the link between deeper snow and more deer counted weakened as that autumn went on. The cutoff date is this screen's own judgement, not a figure from a paper. The factor names the gauge, its elevation and its distance, so a valley spot is told the snow is up at the gauge. Four gauges cover the western Uintas, the upper Weber, the Wasatch above Heber and Boulder Mountain; elsewhere there is no reading. Snow in the forecast is shown and not scored: the studies disagree on whether falling snow, as opposed to snow on the ground, starts deer down, and none tested a forecast.</dd>
      <dt>Heat &middot; moderate</dt><dd>On hot days animals bed in shade through the middle of the day, so expect movement at first and last light. No mule deer or elk study gives a temperature; 70 degrees is a guide's figure. Scored &minus;1, and &minus;2 from 80.</dd>
      <dt>Cold front, and clearing after a storm &middot; weak</dt><dd>Hunters report more daylight movement after a cold snap and on the first calm day after a storm. We found no mule deer or elk study that measured either; a whitetail GPS study found no general pattern. Scored +1 each, as a hunch.</dd>
      <dt>Steady precipitation &middot; weak</dt><dd>Heavy weather keeps animals bedded until it eases; light rain or snow changes little. An elk guide's rule of thumb; no study. Scored &minus;1.</dd>
      <dt>Wind &middot; contested</dt><dd>Studies on deer disagree about wind and movement (all whitetail), so wind is shown for your stalk and scent, not as a reason animals will or will not move. Shown from 18 mph, not scored.</dd>
      <dt>Moon &middot; weak</dt><dd>Hunters report slower mornings after a bright night. A GPS study of 48 whitetail bucks found no effect of the moon's phase or position; there is no mule deer or elk moon study. Shown, not scored.</dd>
      <dt>Barometric pressure &middot; contested</dt><dd>Pressure travels with fronts, wind and temperature, and the studies that tested it alone found no steady effect. Not scored, not shown.</dd>
    </dl>
    <p class="fine" style="padding:12px 16px 0">The rut and the migration overlap in November: when both apply they are listed apart, not blended. Plan statements are herd-wide and typical; individual herds vary. Sources: the Utah DWR mule deer and elk management plans; the Utah and BYU GPS elk work on opening day (Sergeyev and others, 2022); Rodgers and others, 2021, on Wyoming mule deer and roads; Monteith and others, 2011, Rittenhouse and others, 2015, and Anton and others, 2022 and 2025, on snow, cold and when mule deer start down; Rickbeil and others, 2019, on Yellowstone elk; Mississippi State Extension, 2025, on the moon; whitetail GPS weather studies, named as whitetail. Mule deer and elk are not whitetails: most movement-forecast research, and most of the apps, are built on whitetail data. This read says "weak" or "contested" where the Western evidence is thin, and it never claims a percentage. The research notes behind this screen carry the links.</p>`;
}

/* --------------------------------------------------------------- events ---- */
document.addEventListener('click', e => {
  const t = e.target.closest('[data-fx],[data-fxsp]');
  if (!t) return;
  if (t.dataset.fxsp) { FX.species = t.dataset.fxsp === 'elk' ? 'elk' : 'deer'; fxSave(); if (typeof siteEvent === 'function') siteEvent('forecast-species-' + FX.species); render(); return; }
  const v = t.dataset.fx || '';
  if (v === 'open') { tab = 'forecast'; render(); try { window.scrollTo(0, 0); } catch (x) { /* no window */ } return; }
  if (v === 'gps') { fxLocate(); return; }
  if (v === 'town') { fxSetSpot(null); return; }
  if (v === 'refresh') { FX.error = null; fxLoad(fxSpot(), true).then(render, render); render(); return; }
  if (v === 'why') { if (typeof siteEvent === 'function') siteEvent('forecast-why'); openSheet(fxSheetWhy()); return; }
  if (v.startsWith('day:')) { const html = fxSheetDay(+v.slice(4)); if (html) openSheet(html); return; }
  if (v.startsWith('unit:')) { const u = typeof hUnit === 'function' ? hUnit(v.slice(5)) : null; if (u) fxSetSpot(fxUnitSpot(u)); return; }
  if (v.startsWith('at:')) {
    const [lat, lon] = v.slice(3).split(',').map(Number);
    if (isFinite(lat) && isFinite(lon)) fxSetSpot({ lat: +lat.toFixed(4), lon: +lon.toFixed(4), label: t.dataset.fxlabel || 'This spot', kind: 'point' });
  }
});
