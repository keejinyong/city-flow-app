import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const A = require('../alternatives.js');

const NOTES = [
  'Google: 4.6★ (98,200) · Open now',
  'Hours: 08:00-20:00 daily',
  'What to order: Two warm tarts.',
  'Alternatives:',
  '- Manteigaria Belém [4.7★, 5,400 reviews] | Food | Same tart, shorter queue | 38.6968,-9.2010 | https://maps.google.com/?cid=1',
  '  Hours: 08:00-21:00 daily',
  '  What to order: Tarts at the counter.',
  '  Photos:',
  '  - Counter | Tarts in the window | https://photos.example/a.jpg',
  '  Next leg: 9 min walk',
  '- Pastelaria Versailles [4.4★, 6,100 reviews] | Food | Grand 1920s tearoom',
].join('\n');

const STOP = {
  row: 7, name: 'Pastéis de Belém', tag: 'Food', quickTip: '◇ Go before the buses',
  lat: 38.6975, lng: -9.2032, mapsUrl: 'https://maps.google.com/?cid=9', transitNext: '8 min walk', fullNotes: NOTES,
};

test('main notes stop at the Alternatives header', () => {
  const main = A.mainNotes(NOTES);
  assert.match(main, /What to order: Two warm tarts\.$/);
  assert.doesNotMatch(main, /Manteigaria/);
  assert.equal(A.mainNotes('Google: 4.5★'), 'Google: 4.5★');
});

test('parses each alternative with its own notes, pin, link and leg', () => {
  const alts = A.parse(NOTES);
  assert.equal(alts.length, 2);
  const [m, v] = alts;
  assert.equal(m.name, 'Manteigaria Belém');
  assert.equal(m.rating, 4.7);
  assert.equal(m.reviews, 5400);
  assert.equal(m.tag, 'Food');
  assert.equal(m.tip, 'Same tart, shorter queue');
  assert.deepEqual([m.lat, m.lng], [38.6968, -9.201]);
  assert.equal(m.mapsUrl, 'https://maps.google.com/?cid=1');
  assert.equal(m.nextLeg, '9 min walk');
  assert.equal(m.hours, '08:00-21:00 daily');
  assert.match(m.notes, /^Hours: 08:00-21:00 daily\nWhat to order/);
  assert.match(m.notes, /- Counter \| Tarts in the window/);
  assert.equal(v.name, 'Pastelaria Versailles');
  assert.equal(v.lat, null);
  assert.equal(v.tip, 'Grand 1920s tearoom');
});

test('a single short text part is a tag, a sentence is a tip', () => {
  const tagOnly = A.parse('Alternatives:\n- A Vida Portuguesa | Shops');
  assert.equal(tagOnly[0].tag, 'Shops');
  assert.equal(tagOnly[0].tip, '');
  const tipOnly = A.parse('Alternatives:\n- Ler Devagar | Bookshop with a flying bicycle, open late.');
  assert.equal(tipOnly[0].tag, '');
  assert.match(tipOnly[0].tip, /flying bicycle/);
});

test('swap promotes the alternative and keeps the old pick in its place', () => {
  const res = A.swap(STOP, 0);
  assert.equal(res.fields.name, 'Manteigaria Belém');
  assert.equal(res.fields.quickTip, 'Same tart, shorter queue');
  assert.equal(res.fields.lat, 38.6968);
  assert.equal(res.nextLeg, '9 min walk');
  assert.match(res.fields.fullNotes, /^Google: 4\.7★ \(5,400\)\nHours: 08:00-21:00 daily/);
  const after = A.parse(res.fields.fullNotes);
  assert.deepEqual(after.map((a) => a.name), ['Pastéis de Belém', 'Pastelaria Versailles']);
  assert.equal(after[0].rating, 4.6);
  assert.equal(after[0].reviews, 98200);
  assert.equal(after[0].nextLeg, '8 min walk');
  assert.equal(after[0].tip, 'Go before the buses');
  assert.match(after[0].notes, /What to order: Two warm tarts\./);
});

test('swapping twice brings the original notes back intact', () => {
  const once = A.swap(STOP, 0);
  const swapped = Object.assign({}, STOP, once.fields, { transitNext: once.nextLeg });
  const twice = A.swap(swapped, 0);
  assert.equal(twice.fields.name, STOP.name);
  assert.equal(twice.nextLeg, '8 min walk');
  assert.equal(A.mainNotes(twice.fields.fullNotes), A.mainNotes(NOTES));
  assert.deepEqual(A.parse(twice.fields.fullNotes).map((a) => [a.name, a.rating, a.lat, a.nextLeg]),
    A.parse(NOTES).map((a) => [a.name, a.rating, a.lat, a.nextLeg]));
});

test('add and remove rewrite only the alternatives section', () => {
  const added = A.add(STOP, { name: 'Pão Pão Queijo Queijo', rating: 4.3, reviews: 2100, tag: 'Food', tip: 'Sandwich | cheap', lat: 38.697, lng: -9.204 });
  const alts = A.parse(added);
  assert.equal(alts.length, 3);
  assert.equal(alts[2].tip, 'Sandwich / cheap');
  assert.equal(alts[2].reviews, 2100);
  assert.equal(A.mainNotes(added), A.mainNotes(NOTES));
  const removed = A.remove(STOP, 0);
  assert.deepEqual(A.parse(removed).map((a) => a.name), ['Pastelaria Versailles']);
  assert.equal(A.parse(A.remove({ fullNotes: removed }, 0)).length, 0);
  assert.doesNotMatch(A.remove({ fullNotes: removed }, 0), /Alternatives:/);
});

test('opening hours at the slot', () => {
  const TUE = 2;
  const MON = 1;
  assert.equal(A.openState('09:30-18:00, closed Mondays', MON, 600).state, 'closed');
  assert.equal(A.openState('09:30-18:00, closed Mondays', TUE, 600).label, 'Open at 10:00');
  assert.equal(A.openState('09:30-18:00, closed Mondays', TUE, 540).label, 'Opens 09:30');
  assert.equal(A.openState('09:30-18:00', TUE, 1050).label, 'Closes 18:00');
  assert.equal(A.openState('09:30-18:00', TUE, 1110).label, 'Closed at 18:30');
  assert.equal(A.openState('Closed Sundays; list opens 19:30 sharp', TUE, 1185).state, 'unknown');
  assert.equal(A.openState('Mon-Sat 10:00-19:00', 0, 700).label, 'Closed Sun');
  assert.equal(A.openState('Mon-Fri 9:00-17:00, Sat 10:00-14:00', 6, 780).state, 'open');
  assert.equal(A.openState('Tue Closed', TUE, 600).state, 'closed');
  assert.equal(A.openState('10:00-24:00', TUE, 1410).state, 'closing');
  assert.equal(A.openState('18:00-02:00', TUE, 60).state, 'open');
  assert.equal(A.openState('11am-7pm', TUE, 720).state, 'open');
  // "month" and "sunset" are not days
  assert.equal(A.openState('10:00-18:00, sunset tours this month', TUE, 700).state, 'open');
  assert.equal(A.openState('', TUE, 600).state, 'unknown');
});

test('review counts shrink small samples toward a typical rating', () => {
  assert.ok(A.bayes(4.7, 5400) > A.bayes(5.0, 3));
  assert.equal(A.bayes(null, 100), null);
  assert.equal(A.parseCount('5.4k'), 5400);
  assert.equal(A.formatCount(98200), '98k');
  assert.equal(A.formatCount(5400), '5.4k');
});

test('ranking weighs rating, detour and hours, with chips that explain it', () => {
  const prev = { lat: 38.6979, lng: -9.2068 };
  const next = { lat: 38.6957, lng: -9.1929 };
  const current = { lat: 38.6975, lng: -9.2032, rating: 4.6, reviews: 98200, hours: '08:00-20:00 daily' };
  const alts = [
    { index: 0, name: 'Far but famous', rating: 4.9, reviews: 20000, lat: 38.7139, lng: -9.1335, hours: '' },
    { index: 1, name: 'Next door', rating: 4.6, reviews: 3000, lat: 38.6972, lng: -9.2025, hours: '08:00-20:00 daily' },
    { index: 2, name: 'Closed today', rating: 4.8, reviews: 9000, lat: 38.6974, lng: -9.2030, hours: 'Closed Tuesdays' },
  ];
  const { ranked } = A.rank(current, alts, { prev, next, weekday: 2, startMins: 510 });
  assert.deepEqual(ranked.map((r) => r.alt.name), ['Next door', 'Far but famous', 'Closed today']);
  assert.deepEqual(ranked.map((r) => r.rank), [1, 2, 3]);
  const far = ranked.find((r) => r.alt.name === 'Far but famous');
  assert.ok(far.chips.some((c) => /min detour/.test(c.text) && c.tone === 'warn'));
  const closed = ranked.find((r) => r.alt.name === 'Closed today');
  assert.deepEqual(closed.chips[0], { text: 'Closed Tue', tone: 'bad' });
  const near = ranked[0];
  assert.ok(near.chips.some((c) => c.text === 'Open at 08:30' && c.tone === 'good'));
});

test('an open alternative beats a current pick that is closed at the slot', () => {
  const current = { lat: 38.6979, lng: -9.2068, rating: 4.7, reviews: 71500, hours: '09:30-18:00, closed Mondays' };
  const alts = [{ index: 0, name: 'Coaches Museum', rating: 4.5, reviews: 9000, lat: 38.6968, lng: -9.1985, hours: '10:00-18:00' }];
  const { current: cur, ranked } = A.rank(current, alts, { weekday: 1, startMins: 600 });
  assert.equal(cur.open.state, 'closed');
  assert.equal(ranked[0].beatsCurrent, true);
});

test('parses Simple but good prefix and compact cost chip while preserving round-trip', () => {
  const raw = [
    'Google: 4.7★ (1,200)',
    'Alternatives:',
    '- Upscale Grill [4.8★, 2,500 reviews] | Food | Wood-fired tasting menu | 38.6970,-9.2020',
    '  Hours: 12:00-23:00 daily',
    '  Cost: ARS 80,000-110,000 pp (~S$65-90)',
    '- Corner Empanadas [4.6★, 900 reviews] | Food | Simple but good: walk-in oven-baked empanadas | 38.6972,-9.2025',
    '  Hours: 11:00-22:00 daily',
    '  Cost: ARS 12,000-18,000 pp (~S$10-15); cash or card',
  ].join('\n');
  const alts = A.parse(raw);
  assert.equal(alts[0].simple, false);
  assert.equal(alts[0].cost, '~S$65-90');
  assert.equal(alts[1].simple, true);
  assert.equal(alts[1].displayTip, 'walk-in oven-baked empanadas');
  assert.equal(alts[1].tip, 'Simple but good: walk-in oven-baked empanadas');
  assert.equal(alts[1].cost, '~S$10-15');

  const current = { lat: 38.6975, lng: -9.2032, rating: 4.7, reviews: 1200, hours: '12:00-22:00 daily' };
  const ctx = { prev: { lat: 38.6979, lng: -9.2068 }, next: { lat: 38.6957, lng: -9.1929 }, weekday: 2, startMins: 780 };
  const normal = A.rank(current, alts, ctx);
  assert.equal(normal.hasSimple, true);
  assert.equal(normal.ranked[0].alt.name, 'Upscale Grill');
  const simpleRow = normal.ranked.find((r) => r.alt.name === 'Corner Empanadas');
  assert.deepEqual(simpleRow.chips[0], { text: 'Simple & good', tone: 'simple' });
  assert.deepEqual(simpleRow.chips[1], { text: '~S$10-15', tone: 'cost' });

  const prefer = A.rank(current, alts, ctx, { preferSimple: true });
  assert.equal(prefer.ranked[0].alt.name, 'Corner Empanadas');
  assert.equal(prefer.ranked[0].rank, 1);
  assert.equal(A.formatCostChip('~US$5-6/slice (S$6.50-7.75)'), 'S$6.50-7.75');
  assert.equal(A.formatCostChip('~US$14-18/sandwich (~S$18-23)'), '~S$18-23');
});
