import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const P = require('../place-planner.js');

const days = [
  { label: 'Mon 7 Dec (Arrive)', stops: [
    { row: 1, time: '18:00-19:00', name: 'Hotel check-in', tag: 'Base', tier: 'Logistics', lat: 40.7425, lng: -73.9877 },
  ] },
  { label: 'Tue 8 Dec (Nolita + SoHo)', stops: [
    { row: 2, time: '09:00-09:40', name: 'Coffee Project', tag: 'Coffee', tier: '#2 Top', lat: 40.7266, lng: -73.9897 },
    { row: 3, time: '10:30-12:00', name: 'McNally Jackson', tag: 'Shops', tier: '#2 Top', lat: 40.7233, lng: -73.9961 },
    { row: 4, time: '14:00-15:00', name: 'Dominique Ansel', tag: 'Food', tier: '#2 Top', lat: 40.7253, lng: -74.0029 },
    { row: 5, time: '19:00-21:00', name: 'Dinner Upper West', tag: 'Food', tier: '#1 Must', lat: 40.7870, lng: -73.9754 },
  ] },
  { label: 'Wed 9 Dec (Brooklyn)', stops: [
    { row: 6, time: '10:00-11:00', name: 'DUMBO walk', tag: 'Art', tier: '#2 Top', lat: 40.7033, lng: -73.9881 },
    { row: 7, time: '12:00-13:00', name: 'Smorgasburg', tag: 'Food', tier: '#2 Top', lat: 40.7215, lng: -73.9580 },
  ] },
];

const patagonia = {
  lat: 40.7246, lng: -74.0006,
  profile: P.profileForTypes(['clothing_store', 'store']),
  hours: P.hoursFromGooglePeriods([0, 1, 2, 3, 4, 5, 6].map((d) => ({ open: { day: d, hour: 11, minute: 0 }, close: { day: d, hour: 19, minute: 0 } }))),
};

test('shop lands on the SoHo day near SoHo stops', () => {
  const now = new Date(2026, 11, 8, 7, 0);
  const { options } = P.planPlacement(days, patagonia, now);
  const best = options[0];
  assert.equal(best.dayIdx, 1);
  assert.ok(best.arrive >= 660, `arrives after opening, got ${P.fmtClock(best.arrive)}`);
  assert.ok(best.travelIn.mode === 'walk');
});

test('past days and earlier slots today are skipped', () => {
  const now = new Date(2026, 11, 8, 16, 0);
  const { options } = P.planPlacement(days, patagonia, now);
  assert.ok(options.every((o) => o.dayIdx >= 1));
  assert.ok(options.filter((o) => o.dayIdx === 1).every((o) => o.arrive >= 970));
});

test('closed weekday is skipped', () => {
  const hours = P.parseOsmHours('Mo-Tu 10:00-18:00; We off');
  const { options, skippedDays } = P.planPlacement(days, { ...patagonia, hours }, new Date(2026, 11, 8, 7, 0));
  assert.ok(options.every((o) => o.dayIdx !== 2));
  assert.equal(skippedDays[0].reason, 'Closed on Wed');
});

test('never pushes a fixed SHARP stop', () => {
  const d = [{ label: 'Tue 8 Dec', stops: [
    { row: 1, time: '10:00-10:30', name: 'A', lat: 40.72, lng: -74.0 },
    { row: 2, time: '10:40 SHARP', name: 'Tour', lat: 40.72, lng: -74.0 },
  ] }];
  const { options } = P.planPlacement(d, { lat: 40.72, lng: -74.0, profile: P.profileForTypes(['museum']), hours: null }, new Date(2026, 11, 8, 7, 0));
  assert.ok(options.every((o) => o.insertIndex !== 1));
});

test('parses OSM hours and Google overnight', () => {
  const h = P.parseOsmHours('Mo-Fr 08:00-12:00,13:00-17:00; Sa 10:00-14:00; Su off');
  assert.deepEqual(P.windowsForWeekday(h, 1), [[480, 720], [780, 1020]]);
  assert.deepEqual(P.windowsForWeekday(h, 0), []);
  const g = P.hoursFromGooglePeriods([{ open: { day: 5, hour: 18, minute: 0 }, close: { day: 6, hour: 2, minute: 0 } }]);
  assert.deepEqual(P.windowsForWeekday(g, 5), [[1080, 1560]]);
  assert.equal(P.parseOsmHours('24/7').alwaysOpen, true);
});

test('profiles map to publisher tags', () => {
  assert.equal(P.profileForTypes(['coffee_shop']).tag, 'Coffee');
  assert.equal(P.profileForTypes(['cocktail_bar', 'bar']).tag, 'Drink');
  assert.equal(P.profileForTypes(['clothing_store']).tag, 'Shops');
  assert.equal(P.profileForTypes(['italian_restaurant']).tag, 'Food');
});

test('buildStop writes notes in the published format', () => {
  const now = new Date(2026, 11, 8, 7, 0);
  const opt = P.planPlacement(days, patagonia, now).options[0];
  const stop = P.buildStop({
    name: 'Patagonia SoHo', address: '101 Wooster St, New York, NY 10012', lat: 40.7246, lng: -74.0006,
    rating: 4.6, ratingCount: 801, types: ['clothing_store'], typeLabel: 'Clothing store',
    summary: 'Outdoor clothing flagship with Worn Wear repairs.', review: { text: 'Great staff.', rating: 5 },
    photos: [{ url: 'https://example.com/p.jpg', caption: 'Storefront' }], hours: patagonia.hours, source: 'Google',
  }, opt, 'New York');
  assert.match(stop.fullNotes, /^Google: 4\.6★ \(801 reviews\)/);
  assert.match(stop.fullNotes, /\nAddress: 101 Wooster/);
  assert.match(stop.fullNotes, /\nHours: Tue 11:00-19:00/);
  assert.match(stop.fullNotes, /\nGetting here: Walk \d+ min from /);
  assert.match(stop.fullNotes, /\nPhotos:\n- Place \| Storefront \| https:\/\/example.com\/p.jpg/);
  assert.equal(stop.tag, 'Shops');
  assert.equal(stop.tier, '#3 Flex');
  assert.match(stop.quickTip, /^◇ 4\.6★ \(801\) · \d+m walk · till 19:00/);
});
