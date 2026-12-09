(function (global) {
  'use strict';

  const SESSION_KEY = 'punktezettel.session';
  const LEGACY_PREFIX = 'punktezettel.session.v1'; // pre-v2 saves and their ".corrupt.*" backups
  const THEME_KEY = 'punktezettel.theme.v1';
  const LAST_PLAYERS_KEY = 'punktezettel.players.v1';
  const SAVE_DELAY_MS = 150;

  function state() {
    return (global.Pz && global.Pz.state) || require('./state.js');
  }

  function safeGet(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }

  function safeSet(key, value) {
    try {
      localStorage.setItem(key, value);
      return true;
    } catch (e) {
      return false;
    }
  }

  function safeRemove(key) {
    try {
      localStorage.removeItem(key);
    } catch (e) {
      // storage unavailable: nothing to remove
    }
  }

  // Removes saves from older app versions. Returns true if there was one.
  function removeLegacy() {
    const keys = [];
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && k.indexOf(LEGACY_PREFIX) === 0) keys.push(k);
      }
    } catch (e) {
      return false;
    }
    keys.forEach(safeRemove);
    return keys.length > 0;
  }

  // Returns { session } or { session: null, discarded: true } when a stored game was
  // invalid or from an older version and has been deleted.
  function loadSession() {
    const legacy = removeLegacy();
    const raw = safeGet(SESSION_KEY);
    if (raw == null) return { session: null, discarded: legacy };
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch (e) {
      data = null;
    }
    if (!state().validateSession(data)) {
      safeRemove(SESSION_KEY);
      return { session: null, discarded: true };
    }
    return { session: data, discarded: legacy };
  }

  let saveTimer = null;
  let pendingSession = null;
  let errorHandler = null;

  function onSaveError(fn) {
    errorHandler = fn;
  }

  function persist(session) {
    const ok = safeSet(SESSION_KEY, JSON.stringify(session));
    if (!ok && errorHandler) errorHandler();
    return ok;
  }

  function saveSession(session) {
    pendingSession = session;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(flushPending, SAVE_DELAY_MS);
  }

  function cancelPending() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = null;
    pendingSession = null;
  }

  function saveSessionNow(session) {
    cancelPending();
    return persist(session);
  }

  // Writes a pending debounced save immediately (used on pagehide).
  // Returns true/false for the write, or null when nothing was pending.
  function flushPending() {
    if (!pendingSession) return null;
    const session = pendingSession;
    cancelPending();
    return persist(session);
  }

  function clearSession() {
    cancelPending();
    safeRemove(SESSION_KEY);
  }

  function loadTheme() {
    const raw = safeGet(THEME_KEY);
    return raw === 'light' || raw === 'dark' ? raw : 'system';
  }

  function saveTheme(mode) {
    safeSet(THEME_KEY, mode);
  }

  function cleanNames(arr) {
    const S = state();
    return arr
      .filter((n) => typeof n === 'string')
      .map((n) => n.trim().slice(0, S.MAX_NAME_LENGTH))
      .filter((n) => n.length > 0)
      .slice(0, S.MAX_PLAYERS);
  }

  function loadLastPlayers() {
    try {
      const arr = JSON.parse(safeGet(LAST_PLAYERS_KEY));
      return Array.isArray(arr) ? cleanNames(arr) : [];
    } catch (e) {
      return [];
    }
  }

  function saveLastPlayers(names) {
    if (!Array.isArray(names)) return;
    const clean = cleanNames(names);
    if (clean.length >= state().MIN_PLAYERS) safeSet(LAST_PLAYERS_KEY, JSON.stringify(clean));
  }

  const storage = {
    loadSession,
    saveSession,
    saveSessionNow,
    flushPending,
    clearSession,
    onSaveError,
    loadTheme,
    saveTheme,
    loadLastPlayers,
    saveLastPlayers,
  };

  global.Pz = global.Pz || {};
  global.Pz.storage = storage;
  if (typeof module === 'object' && module.exports) module.exports = storage;
})(typeof globalThis !== 'undefined' ? globalThis : this);
