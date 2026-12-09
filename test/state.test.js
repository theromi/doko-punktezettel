'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/state.js');
const { rng, playHands } = require('./helpers.js');

const NAMES = ['Anna', 'Bernd', 'Clara', 'Dieter', 'Elif', 'Frank'];
const game = (n, dealerIndex) => S.createSession(NAMES.slice(0, n), dealerIndex);
const ids = (s) => s.players.map((p) => p.id);
const nameOf = (s, id) => s.players.find((p) => p.id === id).name;
const hand = (over) => ({ dealer: 'a', active: ['a', 'b', 'c', 'd'], winners: ['a', 'b'], baseN: 1, bock: false, ...over });

// ---- Scoring ----

// Written independently from scoreHand: team ±N; a lone player wins/loses N from each opponent.
function oracle(h) {
  const n = h.bock ? h.baseN * 2 : h.baseN;
  const losers = h.active.filter((id) => !h.winners.includes(id));
  const out = {};
  if (h.winners.length === 1 || losers.length === 1) {
    const lone = h.winners.length === 1 ? h.winners[0] : losers[0];
    const sign = h.winners.includes(lone) ? 1 : -1;
    for (const id of h.active) out[id] = id === lone ? sign * n * (h.active.length - 1) : -sign * n;
  } else {
    for (const id of h.active) out[id] = h.winners.includes(id) ? n : -n;
  }
  for (const id of Object.keys(out)) if (out[id] === 0) out[id] = 0;
  return out;
}

test('scoreHand matches an independent oracle and is zero-sum on random hands', () => {
  const rand = rng(42);
  const pool = ['a', 'b', 'c', 'd', 'e', 'f'];
  for (let i = 0; i < 5000; i += 1) {
    const active = pool.slice().sort(() => rand() - 0.5).slice(0, rand() < 0.3 ? 3 : 4);
    const winners = active.filter(() => rand() < 0.5);
    if (winners.length === 0 || winners.length === active.length) continue;
    const h = { active, winners, baseN: Math.floor(rand() * 20), bock: rand() < 0.3 };
    const got = S.scoreHand(h);
    assert.deepStrictEqual(got, oracle(h), JSON.stringify(h));
    assert.equal(Object.values(got).reduce((a, b) => a + b, 0), 0);
  }
});

test('scoreHand concrete values: team, solo won/lost, three players, Bock, N=0', () => {
  const a4 = ['a', 'b', 'c', 'd'];
  assert.deepStrictEqual(S.scoreHand(hand({ baseN: 3 })), { a: 3, b: 3, c: -3, d: -3 });
  assert.deepStrictEqual(S.scoreHand(hand({ baseN: 2, winners: ['a'] })), { a: 6, b: -2, c: -2, d: -2 });
  assert.deepStrictEqual(S.scoreHand(hand({ baseN: 2, winners: ['b', 'c', 'd'] })), { a: -6, b: 2, c: 2, d: 2 });
  assert.deepStrictEqual(S.scoreHand(hand({ baseN: 3, active: ['a', 'b', 'c'], winners: ['a'] })), { a: 6, b: -3, c: -3 });
  assert.deepStrictEqual(S.scoreHand(hand({ baseN: 3, active: ['a', 'b', 'c'], winners: ['b', 'c'] })), { a: -6, b: 3, c: 3 });
  assert.deepStrictEqual(S.scoreHand(hand({ baseN: 2, bock: true, winners: ['a'] })), { a: 12, b: -4, c: -4, d: -4 });
  const zero = S.scoreHand(hand({ baseN: 0, active: a4, winners: ['a'] }));
  for (const v of Object.values(zero)) assert.ok(Object.is(v, 0), 'no -0');
});

test('handValue doubles under Bock without a cap', () => {
  assert.equal(S.handValue({ baseN: 999, bock: true }), 1998);
  assert.equal(S.handValue({ baseN: 7, bock: false }), 7);
});

test('soloist only exists with four active players', () => {
  assert.equal(S.soloist(hand({ winners: ['c'] })), 'c');
  assert.equal(S.soloist(hand({ winners: ['a', 'b', 'd'] })), 'c');
  assert.equal(S.soloist(hand()), null);
  assert.equal(S.soloist(hand({ active: ['a', 'b', 'c'], winners: ['a'] })), null);
  assert.equal(S.lonePlayer(hand({ active: ['a', 'b', 'c'], winners: ['a', 'b'] })), 'c');
});

// ---- Players and sessions ----

test('createSession accepts 3–6 players and rejects 2 or 7', () => {
  for (let n = 3; n <= 6; n += 1) assert.equal(game(n).players.length, n);
  assert.equal(S.createSession(['A', 'B']), null);
  assert.equal(S.createSession(['A', 'B', 'C', 'D', 'E', 'F', 'G']), null);
  assert.equal(S.createSession(['A', ' ', '', 'B']), null, 'empty names do not count');
});

test('createSession honours the first dealer and falls back to the first player', () => {
  const s = game(5, 3);
  assert.equal(nameOf(s, s.firstDealer), 'Dieter');
  const fallback = game(5, 9);
  assert.equal(nameOf(fallback, fallback.firstDealer), 'Anna');
  assert.equal(s.hands.length, 0);
  assert.deepStrictEqual(s.bockRounds, []);
});

test('normalizeNames trims, drops empty names, de-duplicates and caps at 20 characters', () => {
  assert.deepStrictEqual(S.normalizeNames(['  Anna ', '', 'Bernd', 'Anna', 'Anna']), ['Anna', 'Bernd', 'Anna (2)', 'Anna (3)']);
  const long = S.normalizeNames(['x'.repeat(25), 'x'.repeat(25)]);
  assert.deepStrictEqual(long, ['x'.repeat(20), 'x'.repeat(16) + ' (2)']);
});

// ---- Dealer and sitting out ----

test('three and four players: nobody sits out, the deal moves one seat per hand', () => {
  for (const n of [3, 4]) {
    let s = game(n, 1);
    const dealers = [];
    for (let i = 0; i < 2 * n; i += 1) {
      const r = S.nextRound(s);
      assert.deepStrictEqual(r.sitters, []);
      assert.equal(r.active.length, n);
      dealers.push(nameOf(s, r.dealer));
      s = playHands(S, s, 1);
    }
    assert.deepStrictEqual(dealers, [...NAMES.slice(1, n), NAMES[0], ...NAMES.slice(1, n), NAMES[0]]);
  }
});

test('five players: the dealer sits out, everyone exactly once per five hands', () => {
  let s = game(5, 4);
  const sat = [];
  for (let i = 0; i < 10; i += 1) {
    const r = S.nextRound(s);
    assert.deepStrictEqual(r.sitters, [r.dealer]);
    sat.push(nameOf(s, r.sitters[0]));
    s = playHands(S, s, 1);
  }
  assert.deepStrictEqual(sat, ['Elif', 'Anna', 'Bernd', 'Clara', 'Dieter', 'Elif', 'Anna', 'Bernd', 'Clara', 'Dieter']);
});

test('six players: dealer and the opposite player sit out; fair, never twice in a row', () => {
  let s = game(6, 0);
  let prevSitters = [];
  const played = Object.fromEntries(ids(s).map((id) => [id, 0]));
  for (let i = 0; i < 60; i += 1) {
    const r = S.nextRound(s);
    const seat = (id) => ids(s).indexOf(id);
    assert.equal(r.sitters.length, 2);
    assert.equal(Math.abs(seat(r.sitters[0]) - seat(r.sitters[1])), 3, 'opposite seats');
    assert.equal(r.sitters[0], r.dealer);
    for (const id of r.sitters) assert.ok(!prevSitters.includes(id), 'sits out twice in a row');
    prevSitters = r.sitters;
    for (const id of r.active) played[id] += 1;
    s = playHands(S, s, 1);
    if ((i + 1) % 6 === 0) assert.equal(new Set(Object.values(played)).size, 1, 'equal play counts after each full round');
  }
});

test('a manual line-up change does not disturb the rotation afterwards', () => {
  let s = game(6, 0);
  const r = S.nextRound(s); // Anna deals, Anna + Dieter would sit out
  const [anna, bernd, clara, dieter, elif, frank] = ids(s);
  s = S.apply(s, { type: 'addHand', hand: { dealer: r.dealer, active: [anna, dieter, elif, frank], winners: [anna, dieter], baseN: 1, bock: false } });
  assert.equal(s.hands.length, 1);
  const next = S.nextRound(s);
  assert.equal(next.dealer, bernd);
  assert.deepStrictEqual(next.sitters, [bernd, elif]);
  assert.ok(clara);
});

test('the next dealer follows the last hand, also after edits and deletions', () => {
  let s = playHands(S, game(4, 0), 3); // dealers Anna, Bernd, Clara
  const [anna, , , dieter] = ids(s);
  assert.equal(S.nextDealer(s), dieter);
  const last = s.hands[2];
  s = S.apply(s, { type: 'updateHand', index: 2, hand: { ...last, dealer: anna } });
  assert.equal(nameOf(s, S.nextDealer(s)), 'Bernd');
  s = S.apply(s, { type: 'deleteHand', index: 2 });
  assert.equal(nameOf(s, S.nextDealer(s)), 'Clara');
});

// ---- Bock ----

test('a Bock round covers the next P hands and rounds queue up', () => {
  let s = S.apply(game(5), { type: 'addBockRound' });
  assert.equal(S.bockLeft(s), 5);
  assert.equal(S.nextRound(s).bock, true);
  s = S.apply(playHands(S, s, 2), { type: 'addBockRound' });
  assert.equal(S.bockLeft(s), 8);
  s = playHands(S, s, 8);
  assert.equal(S.bockLeft(s), 0);
  assert.equal(S.nextRound(s).bock, false);
  assert.equal(s.hands.filter((h) => h.bock).length, 10);
});

test('deleting an old Bock hand does not restart the Bock round', () => {
  let s = S.apply(playHands(S, game(4), 4), { type: 'addBockRound' });
  s = playHands(S, s, 10); // hands 5–8 Bock, 9–14 normal
  assert.equal(S.bockLeft(s), 0);
  s = S.apply(s, { type: 'deleteHand', index: 5 });
  assert.equal(S.bockLeft(s), 0);
  s = S.apply(s, { type: 'deleteHand', index: 0 }); // before the round
  assert.equal(S.bockLeft(s), 0);
});

test('deleting the latest Bock hand gives the Bock hand back', () => {
  let s = playHands(S, S.apply(game(4), { type: 'addBockRound' }), 2);
  assert.equal(S.bockLeft(s), 2);
  s = S.apply(s, { type: 'deleteHand', index: 1 });
  assert.equal(S.bockLeft(s), 3);
  s = S.apply(s, { type: 'deleteHand', index: 0 });
  assert.equal(S.bockLeft(s), 4);
});

test('deleting hands keeps a running Bock round in place', () => {
  // Round added after 4 hands covers hands 5–8.
  const base = playHands(S, S.apply(playHands(S, game(4), 4), { type: 'addBockRound' }), 2);
  assert.equal(S.bockLeft(base), 2);
  // A hand before the round: the round moves up with the hands behind it.
  assert.equal(S.bockLeft(S.apply(base, { type: 'deleteHand', index: 1 })), 2);
  // The first Bock hand: the round still starts after hand 4, so one more Bock hand is owed.
  assert.equal(S.bockLeft(S.apply(base, { type: 'deleteHand', index: 4 })), 3);
});

test('a hand inside a Bock round entered without Bock still uses up its slot', () => {
  let s = S.apply(game(4), { type: 'addBockRound' });
  s = playHands(S, s, 1, { bock: false });
  assert.equal(s.hands[0].bock, false);
  assert.equal(S.bockLeft(s), 3);
});

// ---- Validation ----

test('validateHand accepts valid hands and rejects each kind of invalid one', () => {
  const s = game(5, 0);
  const r = S.nextRound(s);
  const ok = { dealer: r.dealer, active: r.active, winners: r.active.slice(0, 2), baseN: 2, bock: false };
  assert.equal(S.validateHand(s, ok).valid, true);
  assert.equal(S.validateHand(s, { ...ok, baseN: 0 }).valid, true);
  const all = ids(s);
  const bad = {
    'N negative': { baseN: -1 },
    'N too big': { baseN: 1000 },
    'N fraction': { baseN: 1.5 },
    'N missing': { baseN: null },
    'Bock missing': { bock: undefined },
    'unknown dealer': { dealer: 'nobody' },
    'three of five play': { active: r.active.slice(0, 3), winners: [r.active[0]] },
    'five of five play': { active: all },
    'duplicate active': { active: [r.active[0], r.active[0], r.active[1], r.active[2]] },
    'winner sits out': { winners: [all.find((id) => !r.active.includes(id))] },
    'duplicate winners': { winners: [r.active[0], r.active[0]] },
    'no winner': { winners: [] },
    'everyone wins': { winners: r.active },
  };
  for (const [label, over] of Object.entries(bad)) {
    assert.equal(S.validateHand(s, { ...ok, ...over }).valid, false, label);
  }
});

test('validateSession accepts saved games and rejects broken or outdated ones', () => {
  const good = JSON.parse(JSON.stringify(playHands(S, S.apply(game(6), { type: 'addBockRound' }), 3)));
  assert.equal(S.validateSession(good), true);
  const variants = {
    'version 1': (d) => { d.version = 1; },
    'seven players': (d) => { d.players.push({ id: 'x', name: 'Gina' }); },
    'two players': (d) => { d.players = d.players.slice(0, 2); },
    'duplicate player id': (d) => { d.players[1].id = d.players[0].id; },
    'untrimmed name': (d) => { d.players[0].name = ' Anna'; },
    'long name': (d) => { d.players[0].name = 'x'.repeat(21); },
    'unknown first dealer': (d) => { d.firstDealer = 'x'; },
    'invalid hand': (d) => { d.hands[0].winners = []; },
    'duplicate hand id': (d) => { d.hands[1].id = d.hands[0].id; },
    'Bock round in the future': (d) => { d.bockRounds[0].at = 99; },
    'Bock round too long': (d) => { d.bockRounds[0].count = 7; },
    'hands missing': (d) => { delete d.hands; },
  };
  for (const [label, change] of Object.entries(variants)) {
    const d = JSON.parse(JSON.stringify(good));
    change(d);
    assert.equal(S.validateSession(d), false, label);
  }
  assert.equal(S.validateSession(null), false);
  assert.equal(S.validateSession([]), false);
});

// ---- Changes ----

test('apply never mutates the previous session and ignores invalid changes', () => {
  const s = playHands(S, game(5), 3);
  const before = JSON.stringify(s);
  const r = S.nextRound(s);
  const actions = [
    { type: 'addHand', hand: { dealer: r.dealer, active: r.active, winners: [r.active[0]], baseN: 2, bock: false } },
    { type: 'updateHand', index: 1, hand: { ...s.hands[1], baseN: 9 } },
    { type: 'deleteHand', index: 0 },
    { type: 'addBockRound' },
  ];
  for (const a of actions) assert.notEqual(S.apply(s, a), s, a.type);
  assert.equal(JSON.stringify(s), before);
  assert.equal(S.apply(s, { type: 'addHand', hand: { ...actions[0].hand, winners: [] } }), s);
  assert.equal(S.apply(s, { type: 'deleteHand', index: 7 }), s);
  assert.equal(S.apply(s, { type: 'nope' }), s);
});

test('apply keeps hand ids on update and stores players in seating order', () => {
  const s = playHands(S, game(4), 2);
  const [anna, bernd, clara, dieter] = ids(s);
  const updated = S.apply(s, { type: 'updateHand', index: 0, hand: { dealer: anna, active: [dieter, bernd, anna, clara], winners: [clara, anna], baseN: 3, bock: true } });
  assert.equal(updated.hands[0].id, s.hands[0].id);
  assert.deepStrictEqual(updated.hands[0].active, [anna, bernd, clara, dieter]);
  assert.deepStrictEqual(updated.hands[0].winners, [anna, clara]);
});

// ---- Derived numbers ----

test('totals, series and stats agree, including sitting-out players', () => {
  const s = game(5, 0);
  const [anna, bernd, clara, dieter, elif] = ids(s);
  let g = S.apply(s, { type: 'addHand', hand: { dealer: anna, active: [bernd, clara, dieter, elif], winners: [bernd], baseN: 2, bock: false } }); // solo won by Bernd
  g = S.apply(g, { type: 'addHand', hand: { dealer: bernd, active: [anna, clara, dieter, elif], winners: [anna, clara, dieter], baseN: 1, bock: true } }); // solo lost by Elif
  const t = S.totals(g.players, g.hands);
  assert.deepStrictEqual(t, { [anna]: 2, [bernd]: 6, [clara]: 0, [dieter]: 0, [elif]: -8 });
  assert.equal(Object.values(t).reduce((a, b) => a + b, 0), 0);
  const series = S.series(g.players, g.hands);
  assert.deepStrictEqual(series[anna], [0, 0, 2], 'flat while sitting out');
  assert.deepStrictEqual(series[bernd], [0, 6, 6]);
  const st = Object.fromEntries(S.stats(g.players, g.hands).map((x) => [x.name, x]));
  assert.equal(st.Anna.handsPlayed, 1);
  assert.equal(st.Anna.avgProHand, 2, 'average over hands played, not all hands');
  assert.equal(st.Bernd.solosGewonnen, 1);
  assert.equal(st.Elif.solosVerloren, 1);
  assert.equal(st.Elif.solosGewonnen, 0);
  assert.equal(st.Clara.gewinnquote, 0.5);
  assert.equal(st.Elif.avgProHand, -4);
});

test('three-player hands never count as solos in the statistics', () => {
  const g = playHands(S, game(3), 6);
  for (const x of S.stats(g.players, g.hands)) {
    assert.equal(x.solosGewonnen + x.solosVerloren, 0, x.name);
  }
});

test('formatPreview and formatScore use proper signs', () => {
  const players = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }];
  assert.equal(S.formatPreview(players, hand({ winners: ['a'], baseN: 2 })), 'A +6 · B −2 · C −2 · D −2');
  assert.equal(S.formatScore(0), '0');
});
