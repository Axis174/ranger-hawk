'use strict';

let AC = null, acState = 'idle', acIndex = {};

async function acLoad() {
  if (acState !== 'idle') return;
  acState = 'loading';
  try {
    const response = await fetch('data/' + STATE + '/access_contacts.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error('Access contacts unavailable');
    const data = await response.json();
    if (!data || !Array.isArray(data.properties)) throw new Error('Invalid access contacts');
    const index = {};
    data.properties.forEach(entry => entry.ids.forEach(id => { index[id] = entry; }));
    AC = data; acIndex = index; acState = 'ready';
    render();
  } catch (e) {
    AC = { properties: [] }; acIndex = {}; acState = 'failed';
  }
}

function acFor(id) {
  if (!AC) acLoad();
  return Object.prototype.hasOwnProperty.call(acIndex, id) ? acIndex[id] : null;
}

function acList() {
  return AC ? AC.properties.filter(entry => entry.needs_contact === true) : [];
}

/* No tap-to-call for a landowner, and no formatting of one. The builder redacts these
   numbers before they are written, and the app refuses to present one even if a future
   change let one through: a second lock on the same door. Agency office numbers live in
   config.json and are shown on the Contacts screen as they always were. */
function acWords(text) {
  return esc(text);
}

/* "28 October 2026" from "2026-10-28", read as text. A Date object would print the 27th on
   a phone west of Greenwich. Anything that is not a plain date gives ''. */
const AC_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function acDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof iso === 'string' ? iso : '');
  return m && AC_MONTHS[+m[2] - 1] && +m[3] >= 1 && +m[3] <= 31 ? +m[3] + ' ' + AC_MONTHS[+m[2] - 1] + ' ' + m[1] : '';
}

/* True when the call-first wording is not in UDWR's current listing: it comes from the
   Walk-In Access map service UDWR closed to the public in late October 2026, and the
   builder attaches it only to a property the current listing still shows. */
function acEarlier(entry) {
  return !!entry && typeof entry.earlier === 'string' && entry.earlier !== '';
}

function acBlock(entry) {
  /* entry.asks is UDWR's own current wording and is quoted as theirs. entry.earlier is
     UDWR's wording too, but from the closed service, so it is quoted with the date it was
     last read and never run together with the current words. entry.contact is this app's
     routing line, so it is shown as the app's, not attributed to UDWR. */
  let h = '';
  if (entry.asks) h += '<div class="warnbox" style="margin:12px 16px 0"><b>UDWR says:</b> ' + acWords(entry.asks) + '</div>';
  if (acEarlier(entry)) {
    const day = acDay(entry.earlier_read);
    return h + '<div class="warnbox" style="margin:12px 16px 0"><b>UDWR said' + (day ? ' (last read ' + day + ')' : ' earlier') + ':</b> ' + acWords(entry.earlier) + '</div>'
      + '<p class="fine" style="padding:10px 16px 0"><b>Check before you go.</b> '
      + 'The earlier words are from a Walk-In Access listing UDWR has since closed to the public. Its current listing for this property does not say this, and this app cannot tell whether it still applies. '
      + 'Call the DWR office for the region and ask before you set foot on this property. This app does not carry landowners\' personal numbers. Not legal advice.</p>';
  }
  if (entry.needs_contact === true) h += '<p class="fine" style="padding:10px 16px 0"><b>You must reach the owner before you set foot on this property.</b> '
    + (entry.number_listed === false ? 'UDWR\'s listing gives no number for this property. '
      : 'UDWR publishes the number on its Walk-In Access map at wildlife.utah.gov/walkinaccess. ')
    + 'This app does not carry landowners\' personal numbers. '
    + 'If you are turned away, call the DWR office for the region. Not legal advice.</p>';
  return h;
}

function acSheet(entry) {
  let h = '<h3>' + esc(entry.name) + '</h3><p class="where">' + esc(entry.county) + ' County &middot; ' + esc(entry.program) + '</p>';
  if (entry.lat != null && entry.lon != null && Number.isFinite(Number(entry.lat)) && Number.isFinite(Number(entry.lon))) {
    h += '<div class="acts"><a class="btn" href="https://maps.apple.com/?daddr=' + esc(String(Number(entry.lat))) + ',' + esc(String(Number(entry.lon))) + '&dirflg=d">Directions</a></div>';
  }
  return h + acBlock(entry);
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-ac]');
  if (!t) return;
  const entry = acFor(t.dataset.ac);
  if (entry) openSheet(acSheet(entry));
});

