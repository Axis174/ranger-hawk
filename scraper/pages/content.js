/* Every sentence the static pages, the home page's head and llms.txt say.

   One source so the name, the one-line description and the disclaimer read the
   same in the page titles, Open Graph, JSON-LD, the manifest and llms.txt;
   scraper/test_pages.js holds them equal. {curly} names are filled from
   docs/data/ut at build time by build_pages.js, so a count is never typed by hand.

   Wording rules (README, "Search and AI search"): Ranger Hawk is not the state.
   Never claim it is official, verified or licensed, or that a hunt or a catch is
   legal. Rule text is the agency's, dated. Utah only. Nothing in structured data
   that is not true today: no ratings, reviews or follower counts. */

const SITE = 'https://rangerhawk.com';

const NAME = 'Ranger Hawk';

// The most-read sentence on the site: meta description, og:description, JSON-LD,
// manifest, llms.txt summary. Under 155 characters.
const ONE_LINE = 'Free Utah hunting and fishing app: seasons, hunt units, draw odds, fishing rules in Utah DWR’s own words, access and offline maps.';

// The in-app money screen's own words (site.js, "What Ranger Hawk is not"),
// verbatim; test_pages.js holds them equal.
const DISCLAIMER = 'Ranger Hawk is an independent app. It is not part of, or endorsed by, the Utah Division of Wildlife Resources or any other agency. It shows the agencies\' words and points to their pages. It is not legal advice: confirm with the agency before you hunt or fish.';

const SOURCES = [
  { label: 'Utah DWR guidebooks', url: 'https://wildlife.utah.gov/guidebooks' },
  { label: 'Utah Hunt Planner', url: 'https://hunt.utah.gov/' },
  { label: 'Utah fishing guidebook (PDF)', url: 'https://wildlife.utah.gov/guidebooks/fishing_guidebook.pdf' },
];

const HOME = {
  path: '/',
  title: 'Ranger Hawk: Utah hunting and fishing rules, seasons, maps',
  // Shown in index.html before the app draws its first screen, and to anyone
  // reading without JavaScript. The same words people see, never crawler-only.
  lead: 'Utah hunting seasons, draw odds and access, the fishing rules in Utah DWR’s own words, and maps that work with no signal. Free, on your phone, no account.',
};

const HUNTING = {
  path: '/hunting/',
  unitIndex: {
    path: '/hunting/units/',
    label: 'Every hunt unit, A to Z',
    title: 'Every Utah big game hunt unit, A to Z | Ranger Hawk',
    description: "Utah DWR's big game hunt boundary units, A to Z. Each unit on a {hunt_year} hunt list has a page with its boundary description, seasons and hunts.",
  },
  /* One list per big game species (SEO run, 2026-12-21), at /hunting/species/<slug>/: the units a
     hunt list names for that species, A to Z, each linking its unit page. Keyed by the species name
     as the hunt lists spell it (hunt_units_<year>.json). A species with units and no entry here
     stops the build. {units} and {noun} are filled per page; the lead says only what every unit
     page says of itself. */
  speciesIndex: {
    list: 'Hunt units by species',
    unitsList: 'Units, A to Z',
    others: 'Other species',
    lead: 'The {units} Utah big game hunt units that a {hunt_year} Utah DWR hunt list names for {noun}, A to Z. Each unit’s page has Utah DWR’s boundary description and the unit’s {hunt_year} seasons and hunts as Ranger Hawk reads them.',
    description: 'Utah big game hunt units a {hunt_year} Utah DWR hunt list names for {noun}, A to Z, each linked to its boundary description and hunts.',
    species: {
      'Deer': { slug: 'deer', noun: 'deer', h1: 'Utah deer hunt units', title: 'Utah deer hunt units, {hunt_year} | Ranger Hawk' },
      'Elk': { slug: 'elk', noun: 'elk', h1: 'Utah elk hunt units', title: 'Utah elk hunt units, {hunt_year} | Ranger Hawk' },
      'Pronghorn': { slug: 'pronghorn', noun: 'pronghorn', h1: 'Utah pronghorn hunt units', title: 'Utah pronghorn hunt units, {hunt_year} | Ranger Hawk' },
      'Moose': { slug: 'moose', noun: 'moose', h1: 'Utah moose hunt units', title: 'Utah moose hunt units, {hunt_year} | Ranger Hawk' },
      'Bison': { slug: 'bison', noun: 'bison', h1: 'Utah bison hunt units', title: 'Utah bison hunt units, {hunt_year} | Ranger Hawk' },
      'Mountain Goat': { slug: 'mountain-goat', noun: 'mountain goat', h1: 'Utah mountain goat hunt units', title: 'Utah mountain goat hunt units, {hunt_year} | Ranger Hawk' },
      'Rocky Mountain Bighorn Sheep': { slug: 'rocky-mountain-bighorn-sheep', noun: 'Rocky Mountain bighorn sheep', h1: 'Utah Rocky Mountain bighorn sheep hunt units', title: 'Utah Rocky Mountain bighorn hunt units, {hunt_year} | Ranger Hawk' },
      'Desert Bighorn Sheep': { slug: 'desert-bighorn-sheep', noun: 'desert bighorn sheep', h1: 'Utah desert bighorn sheep hunt units', title: 'Utah desert bighorn hunt units, {hunt_year} | Ranger Hawk' },
    },
  },
  title: 'Utah hunting seasons, units, draw odds, access | Ranger Hawk',
  description: 'Utah bird, turkey and general deer and elk seasons with what is open today, the hunts where you want to go, draw odds for your points, offline maps.',
  h1: 'Utah hunting, in one free app',
  lead: 'Ranger Hawk is a free phone app for hunting in Utah. It shows the bird and turkey seasons and the general deer and elk seasons with whether each is open today, finds the hunts that exist where you want to go, shows Utah DWR’s published draw results for your points, and maps access and hunt units with no signal.',
  sections: [
    { h2: 'Seasons and deadlines',
      p: ['The bird and turkey seasons and the general deer and elk seasons, each with its live open or closed state, and the next deadline as a countdown. A calendar feed puts every deadline in your phone’s own calendar.'] },
    { h2: 'Find a hunt',
      p: ['Type a sentence such as “elk on the Wasatch with a rifle” and get the hunts that exist there this year, matched to Utah DWR’s hunt unit lists and draw results. When something is missing it asks, and it says why it answered what it did. It is a keyword reader, not an AI service, and it needs no signal.'] },
    { h2: 'Draw odds',
      p: ['Pick the draw, the species, resident or nonresident, and your points, and see what happened last year to people with your points, from Utah DWR’s published draw results. Bonus and random permits are shown separately. Your points stay on your phone.'] },
    { h2: 'Access',
      p: ['{access_points} bird hunting access points, nearest first from a Utah town you choose. Each one opens to its season dates, restrictions, required permits, contact and source.'] },
    { h2: 'Maps that work with no signal',
      p: ['All of Utah on one map: roads, dirt two-tracks, trails, Utah DWR properties, Walk-In Access, big game hunt unit lines, Forest Service roads open to motor vehicles, BLM travel rules and land ownership. Tap anywhere for the property and hunt units at that spot. Tap Save map once and the map never needs a connection; the GPS button follows you with no signal.',
          '“Where am I” names the big game hunt boundaries you are standing in and the closest access points.'] },
    { h2: 'Trip plan and trail cameras',
      p: ['A trip plan sends your destination and back-by time to a contact as an ordinary text from your phone. A trail camera log sorts your photos with the likely animals first and charts visits against legal shooting light. Both stay on your phone.'] },
    { h2: 'Where the rules come from',
      p: ['Seasons, hunt units, draw results and access come from Utah DWR’s own guidebooks, published results and map services. A job runs every day that watches those sources for changes, and a reissued guidebook is read by a person before the app changes. Season dates are copied by hand from the guidebooks.'] },
  ],
  faq: [
    { q: 'Is Ranger Hawk free?',
      a: 'Yes. The app and the rules in it are free, with no ads and no account. How Ranger Hawk may earn money later is written out on its own page.' },
    { q: 'Does it work without cell signal?',
      a: 'Yes, once it has been opened online. Seasons, access points and the hunt finder work offline, and the full Utah map works offline after you tap Save map on the Map screen.' },
    { q: 'Is Ranger Hawk a Utah DWR app?',
      a: 'No. It is an independent app, not part of or endorsed by the Utah Division of Wildlife Resources. It says where its information comes from and links to the source so you can confirm it.' },
    { q: 'How do I install it on my phone?',
      a: 'On iPhone, open rangerhawk.com in Safari and choose Share, then Add to Home Screen. On Android, open it in Chrome and choose Install app or Add to Home screen from the menu.' },
  ],
};

const FISHING = {
  path: '/fishing/',
  waterIndex: {
    path: '/fishing/waters/',
    label: 'Every water, A to Z',
    title: 'Utah fishing waters, A to Z | Ranger Hawk',
    description: 'Utah\'s fishing waters A to Z: every guidebook entry and community fishing water, with its county and a link to its rules where it has any.',
  },
  /* /fishing/records/ (SEO plan I12, 2026-12-23), from docs/data/ut/records.json, which
     scraper/build_records.py reads from Utah DWR's "Record fish caught in Utah" page. The
     records table shows DWR's own words; anglers by first name only (Pete, 2026-10-04). No
     IGFA figure appears: IGFA's site terms bar republishing its content, so the page links to
     IGFA's public search instead (research/2026-12-21_seo/IGFA_LINKS_AND_TERMS_2026-12-23.md). */
  records: {
    path: '/fishing/records/',
    label: 'Utah state fish records',
    h1: 'Utah state fish records',
    title: 'Utah state fish records, biggest fish caught | Ranger Hawk',
    description: 'Utah DWR\'s state fish records by species, with weight, length, water and year: catch and keep, catch and release, spearfishing, setline and archery.',
    lead: 'Utah DWR\'s {records} state fish records, as DWR lists them on its own page, in its five categories. Anglers are shown by first name only; DWR\'s page has the full entry and, for some records, a photo.',
    sizeHead: 'Size',
    speciesHead: 'Species',
    caughtBy: 'caught by',
    waterNote: 'A water links to its Ranger Hawk page where exactly one Ranger Hawk water page has that name.',
    worldH2: 'World records',
    world: 'The International Game Fish Association (IGFA) keeps world records for many game fish species; not every Utah record has an IGFA match. To compare a Utah record with the world record, look the species up in IGFA\'s world record search.',
    igfa: { href: 'https://igfa.org/member-services/world-record/search', label: 'IGFA world record search' },
    applyH2: 'Have you caught a record fish?',
    apply: 'Utah DWR\'s records page says: “Submit an application within 90 days of making the catch.”',
    applyLink: 'Utah DWR\'s record fish page',
    more: 'More Utah fishing',
    source: 'Source: Utah DWR, Record fish caught in Utah, read {read}.',
  },
  title: 'Utah fishing rules by water, limits, closures | Ranger Hawk',
  description: 'The rules for each Utah water, the statewide limits that apply, and every emergency change in force today, in Utah DWR’s words, readable with no signal.',
  h1: 'Utah fishing rules, water by water',
  lead: 'Ranger Hawk is a free phone app for fishing in Utah. Type the name of a water and it shows that water’s own rules, the statewide limits that apply, and any emergency change in force today, all in Utah DWR’s words and readable with no signal.',
  sections: [
    { h2: 'Places near you',
      p: ['{fish_places} places to fish from Utah DWR’s own map layers, nearest first by road drive time from a Utah town you choose, each marked with what the app found for it today.'] },
    { h2: 'Every water with rules of its own',
      p: ['All {specific_waters} entries of the guidebook’s rules for specific waters, and the {community_waters} community fishing waters.'] },
    { h2: 'Statewide limits and rules',
      p: ['The daily limits table, {general_rules} of the general rules, and the general rules for spearfishing.'] },
    { h2: 'Closures and emergency changes',
      p: ['Every emergency change in force, with the days it has left, and any statewide closure while it runs, with its dates.'] },
    { h2: 'What opening a water shows',
      p: ['From the top down: anything wrong with the rules as a whole today, any closure or emergency change, the water’s own rules stretch by stretch, the statewide limits with the rows that apply marked, and the rules for groups of waters that may also cover it. Where the app cannot be sure which rule applies, it shows every candidate and says so.'] },
    { h2: 'Where the rules come from',
      p: ['Rules come from Utah DWR’s fishing guidebook and the emergency changes Utah DWR posts beside it; places come from Utah DWR’s map layers. A job runs every day that watches for a new emergency change or a reissued guidebook. A new emergency change is flagged in the job’s log and shown in the app as unread, word for word, until a person has read it into the rules; the rest of the data keeps refreshing every night. A reissued guidebook holds the day’s update until a person has checked it. If the list of changes has not been checked for more than three days, the app says so. Signs at the water govern where a rule says “as posted”.'] },
  ],
  faq: [
    { q: 'Where are the fishing rules for a particular Utah water?',
      a: 'In Utah DWR’s fishing guidebook, under the rules for specific waters, together with the statewide limits and any emergency change. Ranger Hawk shows all three together for the water you pick.' },
    { q: 'Does it work without cell signal?',
      a: 'Yes, once it has been opened online. The rules for every water, the statewide table and the emergency changes it last downloaded are on the phone.' },
    { q: 'Is Ranger Hawk a Utah DWR app?',
      a: 'No. It is an independent app, not part of or endorsed by the Utah Division of Wildlife Resources. It shows Utah DWR’s own words and links to the source so you can confirm them.' },
    { q: 'Does it cover Flaming Gorge, Bear Lake and Lake Powell?',
      a: 'Only Utah’s rules for them. Those waters are shared with Wyoming, Idaho and Arizona, whose rules are not in the app.' },
  ],
};

// Structured data for the home page's WebApplication entry (build_pages.js).
const APP = { applicationCategory: 'SportsApplication', operatingSystem: 'Any (web browser; installable on iPhone and Android)' };

// The privacy and money pages carry the in-app screens' own text (site.js), so
// only their head tags are written here.
const PRIVACY = {
  path: '/privacy/',
  title: 'Privacy | Ranger Hawk',
  description: 'What Ranger Hawk keeps on your phone, what leaves it, and whether visits are counted.',
};

const MONEY = {
  path: '/how-ranger-hawk-makes-money/',
  title: 'How Ranger Hawk makes money | Ranger Hawk',
  description: 'How Ranger Hawk may earn money, how paid links are marked, and what always stays free: the rules.',
};

const DIRECTORY = {
  path: '/directory/',
  title: 'Utah outdoor directory: outfitters, guides, processors, cabins | Ranger Hawk',
  description: 'Utah outfitters, fishing guides, game processors, taxidermists, cabins, lodges, rentals, shops, hunter education and dog trainers, listed free.',
  /* One page per category (SEO run, 2026-12-21; BACKLOG M2), at /directory/<slug>/, drawn by the
     directory screen's own code (docs/directory.js). Keyed by the category id in directory.json.
     A category with listings and no entry here stops the build; a category with fewer than
     MIN_LISTINGS listings stays on /directory/ only. Each description names the category and
     says how it is listed, and says nothing about a rule: the category's notes (directory.json) appear
     on the page as the directory screen draws them, with their links. "Listed free" and "not an endorsement" are the directory screen's own
     claims (dirIntro); if a paid listing ever appears, these lines change with it (CLAUDE.md, Money). */
  categoryList: 'Each category on its own page',
  moreList: 'More of the directory',
  wholeDirectory: 'The whole directory',
  categoryLead: '{listings} {noun} in the Ranger Hawk outdoor directory, A to Z by name.',
  categories: {
    outfitter: { slug: 'hunting-outfitters', noun: 'hunting outfitters and guides',
      h1: 'Utah hunting outfitters and guides', title: 'Utah hunting outfitters and guides | Ranger Hawk',
      description: 'Utah hunting outfitters and guides for elk, deer, bear, lion and more, listed free and linked to their own sites. A listing is not an endorsement.' },
    fishing_guide: { slug: 'fishing-guides', noun: 'fishing guides and fly shops',
      h1: 'Utah fishing guides', title: 'Utah fishing guides and fly shops | Ranger Hawk',
      description: 'Utah fishing guides and fly shops on the Provo, the Green, the Weber and more, listed free and linked to their own sites. Not an endorsement.' },
    packer: { slug: 'pack-trips', noun: 'listings for pack trips and drop camps',
      h1: 'Utah pack trips and drop camps', title: 'Utah pack trips and drop camps | Ranger Hawk',
      description: 'Horseback pack trips and drop camps in Utah, listed free and linked to their own sites. A listing is not an endorsement.' },
    processor: { slug: 'game-processors', noun: 'wild game processors',
      h1: 'Utah wild game processors', title: 'Utah wild game processors | Ranger Hawk',
      description: 'Utah wild game processors for deer, elk and more, listed free and linked to their own sites, with Utah DWR’s notes for hunters in its own words.' },
    taxidermist: { slug: 'taxidermists', noun: 'taxidermists',
      h1: 'Utah taxidermists', title: 'Utah taxidermists | Ranger Hawk',
      description: 'Utah taxidermists for shoulder mounts, European mounts and more, listed free and linked to their own sites. A listing is not an endorsement.' },
    agency_lodging: { slug: 'public-cabins', noun: 'public cabins, yurts and guard stations',
      h1: 'Utah public cabins, yurts and guard stations', title: 'Utah public cabins, yurts and guard stations | Ranger Hawk',
      // True while every listing links to Recreation.gov or Utah State Parks; test_pages.js holds it.
      description: 'Cabins, yurts and guard stations that public agencies rent in Utah, listed free, each linked to its page on Recreation.gov or Utah State Parks.' },
    lodge: { slug: 'lodges-and-cabins', noun: 'lodges, guest ranches and cabin resorts',
      h1: 'Utah lodges, guest ranches and cabins', title: 'Utah lodges, guest ranches and cabins | Ranger Hawk',
      description: 'Utah lodges, guest ranches and cabin resorts, listed free and linked to their own websites. A listing is not an endorsement.' },
    gear_rental: { slug: 'gear-rentals', noun: 'gear rentals',
      h1: 'Utah boat, UTV and ATV rentals', title: 'Utah boat, UTV and ATV rentals | Ranger Hawk',
      description: 'Utah boat, pontoon, kayak, UTV and ATV rentals, listed free and linked to their own sites. A listing is not an endorsement.' },
    shooting_range: { slug: 'shooting-ranges', noun: 'shooting ranges',
      h1: 'Utah shooting ranges', title: 'Utah shooting ranges | Ranger Hawk',
      description: 'Utah public shooting ranges, including the ones Utah DWR runs, listed free and linked to each range’s own page.' },
    shop: { slug: 'archery-and-sporting-goods', noun: 'archery, fly and sporting goods shops',
      h1: 'Utah archery and sporting goods shops', title: 'Utah archery and sporting goods shops | Ranger Hawk',
      description: 'Utah bow shops, fly and tackle shops, and hunting or fishing stores, listed free and linked to their own sites. A listing is not an endorsement.' },
    hunter_education: { slug: 'hunter-education', noun: 'listings for hunter education',
      h1: 'Utah hunter education', title: 'Utah hunter education courses and field days | Ranger Hawk',
      description: 'Utah hunter education: Utah DWR’s own courses and places that host classes or field days, listed free, with DWR’s rule in its own words.' },
    dog_trainer: { slug: 'gun-dog-trainers', noun: 'gun dog trainers and clubs',
      h1: 'Utah gun dog trainers and clubs', title: 'Utah gun dog trainers and clubs | Ranger Hawk',
      description: 'Utah trainers for pointing dogs, flushing dogs and retrievers, and a field-trial club, listed free and linked to their own sites. A listing is not an endorsement.' },
  },
};

const NOT_FOUND = {
  title: 'Page not found | Ranger Hawk',
  h1: 'That page is not here',
  lead: 'The app is at the home page. Hunting and fishing are described on their own pages.',
};

// Pete's about-page copy (brand strategy section 10, 2026-10-07), chosen
// 2026-10-09 "as written, directory lines held": the two sentences about listing
// outfitters wait until the directory exists. One phrase was made true to the
// app: "the rules in the agency's own words, for the state you are standing in,
// current and audited" became the first sentence below (Utah only today; only
// the fishing rules are word for word), and "The mark is a hawk's eye" became
// "a hawk's head built around its eye" (the locked mark is the head, 2026-10-07).
// "We do not take your money" is true today; change it if a paid member feature
// ever launches (strategy section 11).
const ABOUT = {
  label: 'About',
  title: 'About | Ranger Hawk',
  description: 'Why Ranger Hawk exists, what its mark stands for, and what it does not do: book trips or charge for a rule.',
  h1: 'About Ranger Hawk',
  lead: 'Ranger Hawk shows you Utah’s hunting and fishing rules from the agency’s own guidebooks, the fishing rules in the agency’s own words, kept current, and it works when your phone has no signal. It finds the unit, the water and the season, and it tells you plainly when it is not sure.',
  sections: [
    { h2: 'The mark',
      p: ['The mark is a hawk’s head built around its eye, because that is the job: see clearly, then act once. The hawk hunts; its cousin the osprey fishes; the orange eye is for the field and the blue eye is for the water.'] },
    { h2: 'The rules stay free',
      p: ['We do not book trips and we do not take your money. The rules stay free.'] },
  ],
};

// llms.txt (llmstxt.org): H1, a one-paragraph summary, then link lists.
const LLMS = {
  details: [
    'Ranger Hawk is an installable web app (a PWA) for Utah only. It runs on the phone, keeps what the user enters on the phone, and has no account.',
    'Fishing rule text is Utah DWR’s, word for word, shown with its source. Hunting season dates are copied by hand from Utah DWR’s guidebooks. A job runs every day that watches Utah DWR’s guidebooks, published results, emergency changes and map services; a new emergency change is flagged in the job’s log and shown in the app as unread, word for word, until a person has read it into the rules, while the rest of the data keeps refreshing every night; a reissued guidebook holds the day’s update until a person has checked it; and if the list of changes has not been checked for more than three days, the app says so. Where the app cannot be sure a rule applies, it says so rather than guessing.',
    'It does not book trips, take payments or sell tags. The calendar feed of every deadline is at ' + SITE + '/hunt.ics.',
  ],
};

module.exports = { SITE, NAME, APP, ONE_LINE, DISCLAIMER, SOURCES, HOME, HUNTING, FISHING, PRIVACY, MONEY, DIRECTORY, ABOUT, NOT_FOUND, LLMS };
