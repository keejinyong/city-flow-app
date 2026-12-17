import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Geo = require('../geo.js');

test('distanceMeters and haversineKm compute accurate clamped distances and guard missing coords', () => {
  const met = { lat: 40.7794, lng: -73.9632 };
  const neue = { lat: 40.7813, lng: -73.9603 };
  const meters = Geo.distanceMeters(met, neue);
  assert.ok(meters > 280 && meters < 360, `unexpected distance: ${meters}`);
  assert.equal(Geo.distanceMeters(met, met), 0);
  // Antipodal points must not produce NaN from floating-point asin(>1).
  const antipode = Geo.distanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 180 });
  assert.ok(Number.isFinite(antipode) && antipode > 20000000);
  assert.equal(Geo.distanceMeters({ lat: 40.7 }, neue), null);
  assert.equal(Geo.haversineKm(null, neue), null);
});

test('estimateLeg, legMinutes, and estimateTravel classify walks vs transit', () => {
  const a = { lat: 40.7794, lng: -73.9632 };
  const near = { lat: 40.7813, lng: -73.9603 };
  const far = { lat: 40.7128, lng: -74.006 };
  assert.match(Geo.estimateLeg(a, near), /min walk$/);
  assert.match(Geo.estimateLeg(a, far), /min by metro or bus$/);
  assert.ok(Geo.legMinutes(a, near) < 10);
  assert.ok(Geo.legMinutes(a, far) > 25);
  assert.equal(Geo.estimateTravel(0.5).mode, 'walk');
  assert.equal(Geo.estimateTravel(5.0).mode, 'ride');
  assert.equal(Geo.formatDistance(400), '500 m');
  assert.equal(Geo.formatDistance(3000), '3.9 km');
});
