'use strict';
// Shared helpers: a seeded random source, a fake localStorage, and a way to run the real
// state/storage/app code in an isolated context with a recording stand-in for the UI.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS = path.join(__dirname, '..', 'js');

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function fakeLocalStorage(initial, opts) {
  const map = new Map(Object.entries(initial || {}));
  const store = {
    map,
    failWrites: Boolean(opts && opts.failWrites),
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (store.failWrites) throw new Error('QuotaExceededError');
      map.set(k, String(v));
    },
    removeItem: (k) => map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
  return store;
}

// Loads js/state.js, js/storage.js and (optionally) js/app.js into a fresh context.
function load(opts) {
  opts = opts || {};
  const localStorage = fakeLocalStorage(opts.storage, opts);
  const calls = [];
  const record = (name) => (...args) => calls.push({ name, args });
  const ui = {
    init: record('init'),
    renderWelcome: record('renderWelcome'),
    renderSetup: record('renderSetup'),
    renderGame: record('renderGame'),
    renderActiveTab: record('renderActiveTab'),
    showToast: record('showToast'),
    hideToast: record('hideToast'),
    showUpdateBanner: record('showUpdateBanner'),
    syncTheme: record('syncTheme'),
  };
  const ctx = {
    console,
    setTimeout,
    clearTimeout,
    crypto: globalThis.crypto,
    localStorage,
    document: {
      readyState: 'complete',
      addEventListener() {},
      querySelectorAll: () => [],
      documentElement: { removeAttribute() {}, setAttribute() {} },
    },
    window: { addEventListener() {} },
    navigator: {},
    location: { protocol: 'http:' },
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  const run = (file) => vm.runInContext(fs.readFileSync(path.join(JS, file), 'utf8'), ctx, { filename: file });
  run('state.js');
  run('storage.js');
  ctx.Pz.ui = ui;
  if (opts.app) run('app.js');
  const lastToast = () => [...calls].reverse().find((c) => c.name === 'showToast');
  return { S: ctx.Pz.state, storage: ctx.Pz.storage, app: ctx.Pz.app, localStorage, calls, lastToast };
}

// Plays `count` hands following the app's suggestions; the first `winnersCount` active players win.
function playHands(S, session, count, extra) {
  let s = session;
  for (let i = 0; i < count; i += 1) {
    const r = S.nextRound(s);
    s = S.apply(s, {
      type: 'addHand',
      hand: { dealer: r.dealer, active: r.active, winners: r.active.slice(0, 2), baseN: 1, bock: r.bock, ...(extra || {}) },
    });
  }
  return s;
}

// Values created inside the isolated context have foreign prototypes; compare them as plain data.
function plain(v) {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

module.exports = { rng, fakeLocalStorage, load, playHands, plain };
