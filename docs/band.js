/* The place band on Today (v59 brought the USGS aerial; v60 the photo slot).

   Each UDWR region has one picture across the top of Today: a photo of its country where one
   fits the photo rule in CLAUDE.md, and otherwise its USGS National Map aerial. Both ship with
   the app, each as a phone crop (<region>-tall.webp, 800 x 860) and a desktop crop
   (<region>-wide.webp, 1600 x 900): photos in docs/img/photo, aerials in docs/img/aerial.
   placeBand() sets #app's data-band and the two crops as --band-tall and --band-wide, and
   styles.css draws only the one the screen needs, so a phone downloads one picture. The service
   worker keeps that picture the first time it is shown; the pictures are not in its SHELL
   list, so an install does not download them all. Nothing is fetched from an agency while the
   app runs.

   The region is UDWR's own: each town's county as UDWR's property layer places it
   (data/ut/raw_dwr_properties.json); Wayne County is split one to one there, and Torrey goes
   with Southern, UDWR's Cedar City office.

   A caption says what the picture shows and its source. An aerial's names the place in it; a
   photo's names the animal or the scene and its credit, never a place. Every photo was taken in
   its region, is public domain or under a free licence that covers this use, has no EXIF, and
   shows no person, vehicle, sign or home. Sources, licences and checks are in README.md, under
   "Place band". */
const BAND_REGION = {
  ogd: 'northern', log: 'northern',
  slc: 'central', prv: 'central', heber: 'central',
  vrn: 'northeastern',
  prc: 'southeastern', moab: 'southeastern',
  rch: 'southern', torrey: 'southern', cdc: 'southern', stg: 'southern'
};
const BAND_PLACE = {
  northern: 'The Wasatch near Farmington',
  central: 'Mount Timpanogos',
  northeastern: 'Flaming Gorge Reservoir',
  southeastern: 'The Colorado River near Moab',
  southern: 'Cedar Breaks near Cedar City'
};
const BAND_SOURCE = 'USGS aerial';
/* A region with a photo: its caption (the animal or the scene, then the credit). A region not
   listed shows its aerial. */
const BAND_PHOTO = {
  northern: 'Mountain goats in winter · USFS / Art Mackey',
  central: 'Desert marsh · USFWS / Patrick Moffett',
  northeastern: 'Wild turkeys strutting · USFWS',
  southeastern: 'Desert bighorn sheep · BLM / Anna Wasden',
  southern: 'Aspen and sage at sunrise · USFWS / Clint Wirick'
};

/* What a region shows: { kind, tall, wide, caption }. */
function bandPicture(region) {
  const ph = BAND_PHOTO[region];
  if (ph) return { kind: 'photo', tall: 'img/photo/' + region + '-tall.webp', wide: 'img/photo/' + region + '-wide.webp', caption: ph };
  return { kind: 'aerial', tall: 'img/aerial/' + region + '-tall.webp', wide: 'img/aerial/' + region + '-wide.webp', caption: BAND_PLACE[region] + ' · ' + BAND_SOURCE };
}

/* On Today, light the band for the measuring town's region; anywhere else, or for a town
   with no region, clear it. Returns the region shown, or null. */
function placeBand(tabNow, anchor) {
  const region = (tabNow === 'today' && BAND_REGION[anchor]) || null;
  const app = document.getElementById('app'), cap = document.getElementById('bandcap');
  const pic = region ? bandPicture(region) : null;
  if (app) {
    if (pic) {
      app.setAttribute('data-band', region);
      app.style.setProperty('--band-tall', 'url(' + pic.tall + ')');
      app.style.setProperty('--band-wide', 'url(' + pic.wide + ')');
    } else {
      app.removeAttribute('data-band');
      app.style.removeProperty('--band-tall');
      app.style.removeProperty('--band-wide');
    }
  }
  if (cap) { cap.textContent = pic ? pic.caption : ''; cap.hidden = !pic; }
  bandScrolled();
  return region;
}

/* The header sits on the picture at the top of Today and turns solid once the page scrolls. */
function bandScrolled() {
  const app = document.getElementById('app');
  if (!app) return;
  if (typeof scrollY === 'number' && scrollY > 12) app.setAttribute('data-scrolled', ''); else app.removeAttribute('data-scrolled');
}
if (typeof addEventListener === 'function') addEventListener('scroll', bandScrolled, { passive: true });
