(function (global) {
  'use strict';

  const MIN_PLAYERS = 3;
  const MAX_PLAYERS = 6;
  const MAX_NAME_LENGTH = 20;
  const MAX_N = 999;
  const SESSION_VERSION = 2;

  function createId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'id-' + Math.random().toString(36).slice(2) + '-' + Date.now().toString(36);
  }

  // Trims, drops empty names, caps the length and makes duplicates unique ("Anna (2)").
  function normalizeNames(rawNames) {
    const trimmed = rawNames
      .map((n) => String(n ?? '').trim().slice(0, MAX_NAME_LENGTH))
      .filter((n) => n.length > 0);
    const seen = new Set();
    const out = [];
    for (const name of trimmed) {
      let candidate = name;
      for (let i = 2; seen.has(candidate); i += 1) {
        const suffix = ' (' + i + ')';
        candidate = name.slice(0, MAX_NAME_LENGTH - suffix.length) + suffix;
      }
      seen.add(candidate);
      out.push(candidate);
    }
    return out;
  }

  // Players at the table in one hand: all three with three players, otherwise four.
  function activeCount(playerCount) {
    return Math.min(4, playerCount);
  }

  // names: in seating order (clockwise). firstDealerIndex: index into the non-empty names.
  // Returns null unless there are MIN_PLAYERS..MAX_PLAYERS names.
  function createSession(names, firstDealerIndex) {
    const clean = normalizeNames(names);
    if (clean.length < MIN_PLAYERS || clean.length > MAX_PLAYERS) return null;
    const players = clean.map((name) => ({ id: createId(), name }));
    const dealerIdx =
      Number.isInteger(firstDealerIndex) && firstDealerIndex >= 0 && firstDealerIndex < players.length
        ? firstDealerIndex
        : 0;
    return {
      version: SESSION_VERSION,
      players,
      firstDealer: players[dealerIdx].id,
      hands: [],
      bockRounds: [],
    };
  }

  // ---- Seating, dealer and who sits out ----

  function seatAfter(players, id, steps) {
    const i = players.findIndex((p) => p.id === id);
    if (i === -1) return players.length ? players[0].id : null;
    return players[(i + steps) % players.length].id;
  }

  // Nobody sits out with 3–4 players; with 5 the dealer does; with 6 the dealer and the player opposite.
  function defaultSitters(players, dealerId) {
    if (players.length <= 4) return [];
    if (players.length === 5) return [dealerId];
    return [dealerId, seatAfter(players, dealerId, 3)];
  }

  function activeFor(players, sitters) {
    const out = new Set(sitters);
    return players.filter((p) => !out.has(p.id)).map((p) => p.id);
  }

  function nextDealer(session) {
    const hands = session.hands;
    if (hands.length === 0) return session.firstDealer;
    return seatAfter(session.players, hands[hands.length - 1].dealer, 1);
  }

  // Suggestion for the next hand.
  function nextRound(session) {
    const dealer = nextDealer(session);
    const sitters = defaultSitters(session.players, dealer);
    const left = bockLeft(session);
    return {
      dealer,
      sitters,
      active: activeFor(session.players, sitters),
      bock: left > 0,
      bockLeft: left,
    };
  }

  // ---- Bock ----
  // A Bock round covers the next `count` hands after it was added (`at` = hands entered at that time).
  // Rounds added while one is still running are appended after it. Whether a hand was actually
  // doubled is stored on the hand itself; the rounds only decide the default for new hands.

  function bockWindows(rounds) {
    const windows = [];
    let end = 0;
    for (const r of rounds) {
      const start = Math.max(r.at, end);
      end = start + r.count;
      windows.push({ start, end });
    }
    return windows;
  }

  function bockLeft(session) {
    const h = session.hands.length;
    let left = 0;
    for (const w of bockWindows(session.bockRounds)) left += Math.max(0, w.end - Math.max(w.start, h));
    return left;
  }

  // ---- Scoring ----

  function handValue(hand) {
    return hand.bock ? hand.baseN * 2 : hand.baseN;
  }

  // The player who stands alone (1 vs 3, or 1 vs 2 with three active), or null for 2 vs 2.
  function lonePlayer(hand) {
    if (hand.winners.length === 1) return hand.winners[0];
    const losers = hand.active.filter((id) => !hand.winners.includes(id));
    if (losers.length === 1) return losers[0];
    return null;
  }

  // A solo in the Doppelkopf sense: one player against three.
  function soloist(hand) {
    return hand.active.length === 4 ? lonePlayer(hand) : null;
  }

  function scoreHand(hand) {
    const n = handValue(hand);
    const lone = lonePlayer(hand);
    const scores = {};
    for (const id of hand.active) {
      let s;
      if (lone === null) s = hand.winners.includes(id) ? n : -n;
      else if (id === lone) s = (hand.winners.includes(id) ? 1 : -1) * (hand.active.length - 1) * n;
      else s = hand.winners.includes(lone) ? -n : n;
      scores[id] = s === 0 ? 0 : s; // no -0
    }
    return scores;
  }

  // ---- Validation ----

  function validateHand(session, hand) {
    const errors = [];
    if (!hand || typeof hand !== 'object') return { valid: false, errors: ['Ungültige Runde.'] };
    const ids = new Set(session.players.map((p) => p.id));
    const need = activeCount(session.players.length);
    const active = Array.isArray(hand.active) ? hand.active : [];
    const winners = Array.isArray(hand.winners) ? hand.winners : [];

    if (!Number.isInteger(hand.baseN) || hand.baseN < 0 || hand.baseN > MAX_N) {
      errors.push('N muss eine ganze Zahl von 0 bis ' + MAX_N + ' sein.');
    }
    if (typeof hand.bock !== 'boolean') errors.push('Bock fehlt.');
    if (!ids.has(hand.dealer)) errors.push('Geber fehlt.');
    if (active.length !== need || new Set(active).size !== need || !active.every((id) => ids.has(id))) {
      errors.push(
        need === 3
          ? 'Alle 3 Spieler müssen mitspielen.'
          : 'Genau 4 Spieler müssen mitspielen (' + (session.players.length - 4) + ' setzen aus).'
      );
    }
    if (new Set(winners).size !== winners.length || !winners.every((id) => active.includes(id))) {
      errors.push('Gewinner müssen mitspielen.');
    }
    if (winners.length === 0 || winners.length >= active.length) {
      errors.push('Gewinner antippen (mindestens einer, nicht alle).');
    }
    return { valid: errors.length === 0, errors };
  }

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  // Full check of a stored session. Anything that fails is discarded by the caller.
  function validateSession(data) {
    if (!isPlainObject(data) || data.version !== SESSION_VERSION) return false;
    const players = data.players;
    if (!Array.isArray(players) || players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) return false;
    for (const p of players) {
      if (!isPlainObject(p) || typeof p.id !== 'string' || p.id === '' || typeof p.name !== 'string') return false;
      if (p.name !== p.name.trim() || p.name === '' || p.name.length > MAX_NAME_LENGTH) return false;
    }
    if (new Set(players.map((p) => p.id)).size !== players.length) return false;
    if (!players.some((p) => p.id === data.firstDealer)) return false;
    if (!Array.isArray(data.hands) || !Array.isArray(data.bockRounds)) return false;
    const handIds = new Set();
    for (const h of data.hands) {
      if (!isPlainObject(h) || typeof h.id !== 'string' || h.id === '' || handIds.has(h.id)) return false;
      handIds.add(h.id);
      if (!validateHand(data, h).valid) return false;
    }
    for (const r of data.bockRounds) {
      if (!isPlainObject(r) || !Number.isInteger(r.at) || r.at < 0 || r.at > data.hands.length) return false;
      if (!Number.isInteger(r.count) || r.count < 1 || r.count > MAX_PLAYERS) return false;
    }
    return true;
  }

  // ---- Changes (pure: return a new session, or the same one if the change is invalid) ----

  function cleanHand(session, entry, id) {
    const active = new Set(entry.active || []);
    const winners = new Set(entry.winners || []);
    return {
      id,
      dealer: entry.dealer,
      active: session.players.filter((p) => active.has(p.id)).map((p) => p.id),
      winners: session.players.filter((p) => winners.has(p.id)).map((p) => p.id),
      baseN: entry.baseN,
      bock: Boolean(entry.bock),
    };
  }

  function apply(session, action) {
    const hands = session.hands;
    switch (action && action.type) {
      case 'addHand': {
        const hand = cleanHand(session, action.hand, createId());
        if (!validateHand(session, hand).valid) return session;
        return { ...session, hands: hands.concat([hand]) };
      }
      case 'updateHand': {
        const i = action.index;
        if (!Number.isInteger(i) || i < 0 || i >= hands.length) return session;
        const hand = cleanHand(session, action.hand, hands[i].id);
        if (!validateHand(session, hand).valid) return session;
        const next = hands.slice();
        next[i] = hand;
        return { ...session, hands: next };
      }
      case 'deleteHand': {
        const i = action.index;
        if (!Number.isInteger(i) || i < 0 || i >= hands.length) return session;
        return {
          ...session,
          hands: hands.filter((_, k) => k !== i),
          // Rounds added after the deleted hand move up with the hands behind it.
          bockRounds: session.bockRounds.map((r) => (r.at > i ? { ...r, at: r.at - 1 } : r)),
        };
      }
      case 'addBockRound':
        return {
          ...session,
          bockRounds: session.bockRounds.concat([{ at: hands.length, count: session.players.length }]),
        };
      default:
        return session;
    }
  }

  // ---- Derived numbers ----

  function totals(players, hands) {
    const result = {};
    for (const p of players) result[p.id] = 0;
    for (const hand of hands) {
      const scores = scoreHand(hand);
      for (const id of Object.keys(scores)) result[id] = (result[id] || 0) + scores[id];
    }
    return result;
  }

  function series(players, hands) {
    const result = {};
    for (const p of players) result[p.id] = [0];
    for (const hand of hands) {
      const scores = scoreHand(hand);
      for (const p of players) {
        const s = result[p.id];
        s.push(s[s.length - 1] + (scores[p.id] || 0));
      }
    }
    return result;
  }

  function stats(players, hands) {
    return players.map((p) => {
      let punkte = 0;
      let gespielt = 0;
      let gewonnen = 0;
      let solosGewonnen = 0;
      let solosVerloren = 0;
      for (const hand of hands) {
        if (!hand.active.includes(p.id)) continue;
        const won = hand.winners.includes(p.id);
        punkte += scoreHand(hand)[p.id];
        gespielt += 1;
        if (won) gewonnen += 1;
        if (soloist(hand) === p.id) {
          if (won) solosGewonnen += 1;
          else solosVerloren += 1;
        }
      }
      return {
        id: p.id,
        name: p.name,
        punkte,
        handsPlayed: gespielt,
        gewonnen,
        gewinnquote: gespielt > 0 ? gewonnen / gespielt : null,
        avgProHand: gespielt > 0 ? punkte / gespielt : null,
        solosGewonnen,
        solosVerloren,
      };
    });
  }

  function formatScore(v) {
    if (v > 0) return '+' + v;
    if (v < 0) return '−' + Math.abs(v);
    return '0';
  }

  function formatPreview(players, hand) {
    const scores = scoreHand(hand);
    return players
      .filter((p) => hand.active.includes(p.id))
      .map((p) => p.name + ' ' + formatScore(scores[p.id]))
      .join(' · ');
  }

  const state = {
    MIN_PLAYERS,
    MAX_PLAYERS,
    MAX_NAME_LENGTH,
    MAX_N,
    SESSION_VERSION,
    createId,
    normalizeNames,
    activeCount,
    createSession,
    seatAfter,
    defaultSitters,
    activeFor,
    nextDealer,
    nextRound,
    bockWindows,
    bockLeft,
    handValue,
    lonePlayer,
    soloist,
    scoreHand,
    validateHand,
    validateSession,
    apply,
    totals,
    series,
    stats,
    formatScore,
    formatPreview,
  };

  global.Pz = global.Pz || {};
  global.Pz.state = state;
  if (typeof module === 'object' && module.exports) module.exports = state;
})(typeof globalThis !== 'undefined' ? globalThis : this);
