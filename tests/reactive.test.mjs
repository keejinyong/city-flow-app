import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { signal, computed, effect, batch, untrack } = require('../reactive.js');

test('effect runs once now and again on change', () => {
  const s = signal(1);
  const seen = [];
  effect(() => seen.push(s()));
  s.set(2);
  s.set(2); // equal value: no run
  assert.deepEqual(seen, [1, 2]);
});

test('computed caches and recomputes only when a source changes', () => {
  const a = signal(2);
  let runs = 0;
  const sq = computed(() => {
    runs += 1;
    return a() * a();
  });
  assert.equal(sq(), 4);
  assert.equal(sq(), 4);
  assert.equal(runs, 1);
  a.set(3);
  assert.equal(sq(), 9);
  assert.equal(runs, 2);
});

test('diamond dependencies update glitch-free in one effect run', () => {
  const first = signal('Ada');
  const last = signal('Lovelace');
  const full = computed(() => `${first()} ${last()}`);
  const upper = computed(() => full().toUpperCase());
  const seen = [];
  effect(() => seen.push(`${full()}|${upper()}`));
  batch(() => {
    first.set('Grace');
    last.set('Hopper');
  });
  assert.deepEqual(seen, ['Ada Lovelace|ADA LOVELACE', 'Grace Hopper|GRACE HOPPER']);
});

test('equal computed result does not wake downstream effects', () => {
  const n = signal(3);
  const isOdd = computed(() => n() % 2 === 1);
  let runs = 0;
  effect(() => {
    isOdd();
    runs += 1;
  });
  n.set(5);
  n.set(7);
  assert.equal(runs, 1);
  n.set(8);
  assert.equal(runs, 2);
});

test('dynamic dependencies drop branches no longer read', () => {
  const useA = signal(true);
  const a = signal('a');
  const b = signal('b');
  const seen = [];
  effect(() => seen.push(useA() ? a() : b()));
  useA.set(false);
  a.set('a2'); // no longer a dependency
  b.set('b2');
  assert.deepEqual(seen, ['a', 'b', 'b2']);
});

test('cleanup runs before re-run and on dispose', () => {
  const s = signal(0);
  const log = [];
  const stop = effect(() => {
    const v = s();
    log.push(`run ${v}`);
    return () => log.push(`clean ${v}`);
  });
  s.set(1);
  stop();
  s.set(2);
  assert.deepEqual(log, ['run 0', 'clean 0', 'run 1', 'clean 1']);
});

test('untrack reads without subscribing', () => {
  const tracked = signal(1);
  const quiet = signal(1);
  let runs = 0;
  effect(() => {
    tracked();
    untrack(() => quiet());
    runs += 1;
  });
  quiet.set(2);
  assert.equal(runs, 1);
  tracked.set(2);
  assert.equal(runs, 2);
});

test('equals:false signal notifies on every set (in-place mutations)', () => {
  const box = signal({ n: 1 }, { equals: false });
  const seen = [];
  effect(() => seen.push(box().n));
  const obj = box.peek();
  obj.n = 2;
  box.set(obj);
  assert.deepEqual(seen, [1, 2]);
});

test('writes inside an effect settle in the same flush', () => {
  const src = signal(1);
  const mirror = signal(0);
  effect(() => mirror.set(src() * 10));
  const seen = [];
  effect(() => seen.push(mirror()));
  src.set(2);
  assert.deepEqual(seen, [10, 20]);
});

test('an effect that throws does not stop other effects', () => {
  const s = signal(0);
  const seen = [];
  const origError = console.error;
  console.error = () => {};
  try {
    effect(() => {
      if (s() === 1) throw new Error('boom');
    });
    effect(() => seen.push(s()));
    s.set(1);
    s.set(2);
  } finally {
    console.error = origError;
  }
  assert.deepEqual(seen, [0, 1, 2]);
});

test('custom equals is never called before the first result exists', () => {
  const src = signal([1, 2]);
  const calls = [];
  const list = computed(() => src().slice(), {
    equals: (a, b) => {
      calls.push([a, b]);
      return a.length === b.length && a.every((v, i) => v === b[i]);
    },
  });
  const seen = [];
  effect(() => seen.push(list().join(',')));
  src.set([1, 2]); // new array, same contents: cut off by equals
  src.set([3]);
  assert.deepEqual(seen, ['1,2', '3']);
  assert.ok(calls.every(([a]) => Array.isArray(a)));
});
