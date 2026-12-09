'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, plain } = require('./helpers.js');

const NAMES = ['Anna', 'Bernd', 'Clara', 'Dieter', 'Elif'];

function started(players) {
  const env = load({ app: true });
  env.app.startGame(NAMES.slice(0, players || 4), 0);
  return env;
}

function addHand(env, over) {
  const { app, S } = env;
  const r = S.nextRound(app.session);
  return app.addHand({ dealer: r.dealer, active: r.active, winners: r.active.slice(0, 2), baseN: 1, bock: r.bock, ...over });
}

test('opening "Neues Spiel" and going back keeps the saved game', () => {
  const env = started();
  addHand(env);
  addHand(env);
  env.storage.flushPending();
  env.app.showWelcome();
  env.app.newGame('welcome');
  env.app.backFromSetup('welcome');
  assert.equal(env.storage.loadSession().session.hands.length, 2);
  const welcome = env.calls.filter((c) => c.name === 'renderWelcome').pop();
  assert.deepStrictEqual(plain(welcome.args[0]), { hasSession: true });
});

test('going back from setup opened in a game returns to that game', () => {
  const env = started();
  addHand(env);
  env.app.newGame('game');
  env.app.backFromSetup('game');
  assert.equal(env.app.session.hands.length, 1);
  assert.equal(env.calls[env.calls.length - 1].name, 'renderGame');
});

test('starting a new game replaces the saved one', () => {
  const env = started();
  addHand(env);
  assert.equal(env.app.hasSavedGame(), true);
  assert.equal(env.app.startGame(['X', 'Y', 'Z'], 1), true);
  assert.deepStrictEqual(plain(env.storage.loadSession().session.players.map((p) => p.name)), ['X', 'Y', 'Z']);
  assert.equal(env.app.startGame(['X', 'Y'], 0), false, 'too few players');
  assert.equal(env.app.startGame(['A', 'B', 'C', 'D', 'E', 'F', 'G'], 0), false, 'too many players');
});

test('undo reverts the last action of any kind, step by step', () => {
  const env = started();
  addHand(env, { baseN: 1 });
  addHand(env, { baseN: 2 });
  addHand(env, { baseN: 3 });
  const h0 = env.app.session.hands[0];
  env.app.updateHand(0, { ...h0, baseN: 5 });
  env.app.addBockRound();
  env.app.deleteHand(1);
  const steps = [];
  while (env.app.canUndo()) {
    env.app.undo();
    steps.push(env.app.session.hands.map((h) => h.baseN).join(',') + '|bock' + env.S.bockLeft(env.app.session));
  }
  assert.deepStrictEqual(steps, ['5,2,3|bock4', '5,2,3|bock0', '1,2,3|bock0', '1,2|bock0', '1|bock0', '|bock0']);
});

test('undo is saved', () => {
  const env = started();
  addHand(env);
  addHand(env);
  env.app.undo();
  env.storage.flushPending();
  assert.equal(env.storage.loadSession().session.hands.length, 1);
});

test('a toast\'s undo button does nothing once something else happened', () => {
  const env = started();
  addHand(env);
  const staleUndo = env.lastToast().args[1].onAction;
  addHand(env);
  staleUndo();
  assert.equal(env.app.session.hands.length, 2);

  env.app.deleteHand(0);
  const restore = env.lastToast().args[1].onAction;
  env.app.startGame(['X', 'Y', 'Z'], 0);
  assert.doesNotThrow(restore);
  assert.equal(env.app.session.players[0].name, 'X');
  assert.equal(env.app.session.hands.length, 0);
});

test('the toast\'s undo button works right after the action', () => {
  const env = started();
  addHand(env);
  env.lastToast().args[1].onAction();
  assert.equal(env.app.session.hands.length, 0);
});

test('invalid hands are not entered and leave no undo step', () => {
  const env = started();
  assert.equal(addHand(env, { winners: [] }), false);
  assert.equal(env.app.session.hands.length, 0);
  assert.equal(env.app.canUndo(), false);
});

test('starting the app with an outdated save deletes it and says so', () => {
  const env = load({ app: true, storage: { 'punktezettel.session.v1': '{"version":1,"players":[]}' } });
  const toast = env.calls.find((c) => c.name === 'showToast');
  assert.match(toast.args[0], /ungültig oder veraltet/);
  assert.deepStrictEqual(plain(env.calls.find((c) => c.name === 'renderWelcome').args[0]), { hasSession: false });
  assert.equal(env.localStorage.length, 0);
});

test('a failed save is reported to the user', () => {
  const env = load({ app: true, failWrites: true });
  env.app.startGame(NAMES.slice(0, 4), 0);
  assert.match(env.lastToast().args[0], /Speichern fehlgeschlagen/);
});
