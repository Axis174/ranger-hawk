/* The place band on Today (v57, look B, Pete's pick on 2026-12-15).

   One USGS National Map aerial per UDWR region, shipped with the app in docs/img/aerial:
   a phone crop (<region>-tall.webp, about 60 KB) and a desktop crop (<region>-wide.webp,
   about 95 KB). styles.css picks the file from #app's data-band attribute, so a phone
   downloads only the one picture it shows. The service worker keeps that picture the first
   time it is shown; the pictures are not in its SHELL list, so an install does not download
   all ten. Nothing is fetched from the National Map while the app runs.

   The region is UDWR's own: each town's county as UDWR's property layer places it
   (data/ut/raw_dwr_properties.json); Wayne County is split one to one there, and Torrey goes
   with Southern, UDWR's Cedar City office. The caption names the place in the picture and its
   source. Every picture is region-scale, 34 to 40 m a pixel, so no person, vehicle or
   individual home can be made out. The crop boxes are in README.md, under "Place band". */
const BAND_REGION = {
  ogd: 'northern', log: 'northern',
  slc: 'central', prv: 'central', heber: 'central',
  vrn: 'northeastern',
  prc: 'southeastern', moab: 'southeastern',
  rch: 'southern', torrey: 'southern', cdc: 'southern', stg: 'southern'
};
const BAND_PLACE = {
  northern: 'The Wasatch near Farmington',
  central: 'Mount Timpanogos and Utah Lake',
  northeastern: 'Flaming Gorge Reservoir',
  southeastern: 'The Colorado River near Moab',
  southern: 'Cedar Breaks near Cedar City'
};
const BAND_SOURCE = 'USGS aerial';

/* On Today, light the band for the measuring town's region; anywhere else, or for a town
   with no region, clear it. Returns the region shown, or null. */
function placeBand(tabNow, anchor) {
  const region = (tabNow === 'today' && BAND_REGION[anchor]) || null;
  const app = document.getElementById('app'), cap = document.getElementById('bandcap');
  if (app) { if (region) app.setAttribute('data-band', region); else app.removeAttribute('data-band'); }
  if (cap) { cap.textContent = region ? BAND_PLACE[region] + ' · ' + BAND_SOURCE : ''; cap.hidden = !region; }
  return region;
}
