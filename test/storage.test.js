'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, playHands, plain } = require('./helpers.js');

const KEY = 'punktezettel.session';

function savedGame(S, players) {
  const s = S.createSession(['Anna', 'Bernd', 'Clara', 'Dieter', 'Elif', 'Frank'].slice(0, players || 4), 0);
  return playHands(S, S.apply(s, { type: 'addBockRound' }), 3);
}

test('a saved game loads back unchanged', () => {
  const { S, storage } = load();
  const s = savedGame(S, 6);
  assert.equal(storage.saveSessionNow(s), true);
  assert.deepStrictEqual(plain(storage.loadSession().session), plain(s));
  assert.equal(storage.loadSession().discarded, false);
});

test('invalid or outdated saves are deleted', () => {
  const { S } = load();
  const good = JSON.parse(JSON.stringify(savedGame(S)));
  const payloads = {
    'not JSON': '{oops',
    'version 1': JSON.stringify({ ...good, version: 1 }),
    'seven players': JSON.stringify({ ...good, players: good.players.concat([1, 2, 3].map((i) => ({ id: 'x' + i, name: 'X' + i }))) }),
    'broken hand': JSON.stringify({ ...good, hands: [{ id: 'h' }] }),
  };
  for (const [label, raw] of Object.entries(payloads)) {
    const { storage, localStorage } = load({ storage: { [KEY]: raw } });
    assert.deepStrictEqual(plain(storage.loadSession()), { session: null, discarded: true }, label);
    assert.equal(localStorage.getItem(KEY), null, label);
  }
});

test('saves from the previous app version and their backups are removed', () => {
  const { storage, localStorage } = load({
    storage: {
      'punktezettel.session.v1': '{"version":1}',
      'punktezettel.session.v1.corrupt.1.abc': 'x',
      'punktezettel.theme.v1': 'dark',
    },
  });
  assert.deepStrictEqual(plain(storage.loadSession()), { session: null, discarded: true });
  assert.deepStrictEqual([...localStorage.map.keys()], ['punktezettel.theme.v1']);
  assert.deepStrictEqual(plain(storage.loadSession()), { session: null, discarded: false }, 'reported only once');
});

test('debounced saves are written by flushPending, which reports whether it wrote', () => {
  const { S, storage, localStorage } = load();
  assert.equal(storage.flushPending(), null);
  const s = savedGame(S);
  storage.saveSession(s);
  assert.equal(localStorage.getItem(KEY), null, 'not written yet');
  assert.equal(storage.flushPending(), true);
  assert.notEqual(localStorage.getItem(KEY), null);
  assert.equal(storage.flushPending(), null);
});

test('a failing write calls the error handler', () => {
  const { S, storage } = load({ failWrites: true });
  let errors = 0;
  storage.onSaveError(() => (errors += 1));
  assert.equal(storage.saveSessionNow(savedGame(S)), false);
  storage.saveSession(savedGame(S));
  assert.equal(storage.flushPending(), false);
  assert.equal(errors, 2);
});

test('remembered player names are cleaned and capped at six', () => {
  const { storage } = load();
  storage.saveLastPlayers([' A ', 'B', '', 'C', 'D', 'E', 'F', 'G', 42]);
  assert.deepStrictEqual(plain(storage.loadLastPlayers()), ['A', 'B', 'C', 'D', 'E', 'F']);
  storage.saveLastPlayers(['X', 'Y']);
  assert.deepStrictEqual(plain(storage.loadLastPlayers()), ['A', 'B', 'C', 'D', 'E', 'F'], 'fewer than 3 names are not stored');
});
