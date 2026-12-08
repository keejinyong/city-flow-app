/*
 * City Flow reactive core: signals, computed values and effects.
 *
 * State lives in signals. Derived data lives in computed values that cache
 * their result and only recompute when something they read has changed.
 * Views are effects: they re-run on their own when a value they read changes,
 * and never otherwise. Updates are glitch-free (push-pull with dirty/check
 * colouring), so an effect never sees a half-updated mix of old and new state,
 * and a computed that recomputes to an equal value does not wake anything
 * downstream.
 *
 *   const count = signal(0);
 *   const double = computed(() => count() * 2);
 *   effect(() => { label.textContent = double(); });
 *   count.set(4);                    // label shows 8
 *   batch(() => { a.set(1); b.set(2); });   // effects run once, after both
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Reactive = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CLEAN = 0;
  const CHECK = 1;
  const DIRTY = 2;

  let observer = null; // node currently evaluating
  let collected = null; // sources read by that node in this run
  let batchDepth = 0;
  let flushing = false;
  const queue = [];

  function defaultEquals(a, b) {
    return Object.is(a, b);
  }

  function neverEqual() {
    return false;
  }

  class Node {
    constructor(fn, value, equals, isEffect) {
      this.fn = fn;
      this.value = value;
      this.hasValue = false;
      this.equals = equals === false ? neverEqual : equals || defaultEquals;
      this.isEffect = Boolean(isEffect);
      this.sources = [];
      this.observers = new Set();
      this.state = fn ? DIRTY : CLEAN;
      this.cleanup = null;
      this.disposed = false;
    }

    read() {
      if (observer && collected && !this.disposed && collected[collected.length - 1] !== this && !collected.includes(this)) {
        collected.push(this);
      }
      if (this.fn) this.refresh();
      return this.value;
    }

    write(next) {
      if (this.fn) throw new Error('Cannot set a computed value');
      if (this.equals(this.value, next)) return;
      this.value = next;
      this.observers.forEach((o) => o.mark(DIRTY));
      if (batchDepth === 0) flush();
    }

    mark(state) {
      if (this.state >= state) return;
      if (this.state === CLEAN && this.isEffect && !this.disposed) queue.push(this);
      this.state = state;
      this.observers.forEach((o) => o.mark(CHECK));
    }

    refresh() {
      if (this.disposed) return;
      if (this.state === CHECK) {
        for (const src of this.sources) {
          src.refresh();
          if (this.state === DIRTY) break;
        }
      }
      if (this.state === DIRTY) this.run();
      this.state = CLEAN;
    }

    run() {
      const prevObserver = observer;
      const prevCollected = collected;
      const previous = this.value;
      const hadValue = this.hasValue;
      observer = this;
      collected = [];
      if (this.cleanup) {
        const c = this.cleanup;
        this.cleanup = null;
        try {
          c();
        } catch (err) {
          reportError(err);
        }
      }
      let ok = false;
      try {
        const result = this.fn(previous);
        if (this.isEffect) {
          if (typeof result === 'function') this.cleanup = result;
        } else {
          this.value = result;
          this.hasValue = true;
        }
        ok = true;
      } finally {
        const fresh = collected;
        this.sources.forEach((s) => {
          if (!fresh.includes(s)) s.observers.delete(this);
        });
        fresh.forEach((s) => s.observers.add(this));
        this.sources = fresh;
        observer = prevObserver;
        collected = prevCollected;
        if (!ok) this.state = CLEAN;
      }
      // A first computation always counts as a change; custom equals only
      // ever compares two real results.
      if (!this.isEffect && (!hadValue || !this.equals(previous, this.value))) {
        this.observers.forEach((o) => {
          o.state = DIRTY;
        });
      }
    }

    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      this.sources.forEach((s) => s.observers.delete(this));
      this.sources = [];
      if (this.cleanup) {
        const c = this.cleanup;
        this.cleanup = null;
        try {
          c();
        } catch (err) {
          reportError(err);
        }
      }
    }
  }

  function reportError(err) {
    if (typeof console !== 'undefined') console.error(err);
  }

  function flush() {
    if (flushing) return;
    flushing = true;
    let guard = 0;
    try {
      while (queue.length) {
        const node = queue.shift();
        if (node.disposed) continue;
        guard += 1;
        if (guard > 100000) throw new Error('Reactive update loop did not settle');
        try {
          node.refresh();
        } catch (err) {
          reportError(err);
        }
      }
    } finally {
      flushing = false;
    }
  }

  /** A writable value. Read by calling it; write with .set() or .update(). */
  function signal(initial, options) {
    const node = new Node(null, initial, options && options.equals, false);
    const read = () => node.read();
    read.set = (v) => node.write(v);
    read.update = (fn) => node.write(fn(node.value));
    read.peek = () => node.value;
    return read;
  }

  /** A cached value derived from other signals or computed values. */
  function computed(fn, options) {
    const node = new Node(fn, undefined, options && options.equals, false);
    const read = () => node.read();
    read.peek = () => untrack(read);
    read.dispose = () => node.dispose();
    return read;
  }

  /**
   * Run fn now and again whenever anything it read changes. fn may return a
   * cleanup function, called before the next run and on dispose.
   */
  function effect(fn) {
    const node = new Node(fn, undefined, null, true);
    try {
      node.run();
    } catch (err) {
      reportError(err);
    }
    node.state = CLEAN;
    return () => node.dispose();
  }

  /** Apply several writes, then run the affected effects once. */
  function batch(fn) {
    batchDepth += 1;
    try {
      return fn();
    } finally {
      batchDepth -= 1;
      if (batchDepth === 0) flush();
    }
  }

  /** Read signals inside fn without subscribing the current effect to them. */
  function untrack(fn) {
    const prevObserver = observer;
    const prevCollected = collected;
    observer = null;
    collected = null;
    try {
      return fn();
    } finally {
      observer = prevObserver;
      collected = prevCollected;
    }
  }

  return { signal, computed, effect, batch, untrack };
});
