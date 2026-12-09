(function (global) {
  'use strict';

  const UNDO_LIMIT = 100;
  const THEME_COLORS = { light: '#f6f4ef', dark: '#141518' };

  function state() {
    return global.Pz.state;
  }

  function storage() {
    return global.Pz.storage;
  }

  function ui() {
    return global.Pz.ui;
  }

  const app = {
    session: null, // the running game, or null outside a game
    history: [], // earlier sessions, for undo (in memory only)
    theme: 'system',
    tab: 'tabelle',

    setTheme(mode) {
      this.theme = mode;
      storage().saveTheme(mode);
      applyTheme(mode);
      ui().syncTheme();
      if (this.tab === 'verlauf' && this.session) ui().renderActiveTab();
    },

    setTab(tab) {
      if (!this.session) return; // tabs only exist in a running game
      this.tab = tab;
      ui().renderActiveTab({ scroll: 'bottom' });
    },

    showWelcome() {
      this.session = null;
      this.history = [];
      ui().renderWelcome({ hasSession: Boolean(storage().loadSession().session) });
    },

    continueGame() {
      const loaded = storage().loadSession();
      if (!loaded.session) {
        this.showWelcome();
        return;
      }
      this.session = loaded.session;
      this.history = [];
      this.tab = 'tabelle';
      ui().renderGame();
    },

    // Opens the setup screen. Nothing is deleted until a new game actually starts.
    // from: 'welcome' or 'game' (where "Zurück" leads).
    newGame(from) {
      storage().flushPending();
      ui().renderSetup(storage().loadLastPlayers(), { back: from === 'game' && this.session ? 'game' : 'welcome' });
    },

    backFromSetup(to) {
      if (to === 'game' && this.session) ui().renderGame();
      else this.showWelcome();
    },

    hasSavedGame() {
      return Boolean(this.session) || Boolean(storage().loadSession().session);
    },

    // Returns false if the names don't make a valid game.
    startGame(names, firstDealerIndex) {
      const session = state().createSession(names, firstDealerIndex);
      if (!session) return false;
      this.session = session;
      this.history = [];
      storage().saveLastPlayers(session.players.map((p) => p.name));
      storage().saveSessionNow(session);
      this.tab = 'tabelle';
      ui().renderGame();
      return true;
    },

    dispatch(action, message) {
      const prev = this.session;
      if (!prev) return false;
      const next = state().apply(prev, action);
      if (next === prev) return false;
      this.history.push(prev);
      if (this.history.length > UNDO_LIMIT) this.history.shift();
      this.session = next;
      storage().saveSession(next);
      ui().renderActiveTab({ scroll: action.type === 'addHand' ? 'bottom' : 'keep' });
      ui().showToast(message, {
        actionLabel: 'Rückgängig',
        // Only undo if nothing else happened since this toast appeared.
        onAction: () => {
          if (this.session === next) this.undo();
        },
      });
      return true;
    },

    addHand(hand) {
      return this.dispatch({ type: 'addHand', hand }, 'Runde ' + (this.session.hands.length + 1) + ' eingetragen');
    },

    updateHand(index, hand) {
      return this.dispatch({ type: 'updateHand', index, hand }, 'Runde ' + (index + 1) + ' gespeichert');
    },

    deleteHand(index) {
      return this.dispatch({ type: 'deleteHand', index }, 'Runde ' + (index + 1) + ' gelöscht');
    },

    addBockRound() {
      const count = this.session ? this.session.players.length : 0;
      return this.dispatch({ type: 'addBockRound' }, 'Bockrunde: ' + count + ' Hände zählen doppelt');
    },

    canUndo() {
      return this.history.length > 0;
    },

    undo() {
      if (!this.session || !this.history.length) return false;
      this.session = this.history.pop();
      storage().saveSession(this.session);
      ui().renderActiveTab({ scroll: 'keep' });
      ui().showToast('Rückgängig gemacht');
      return true;
    },
  };

  function applyTheme(mode) {
    const root = document.documentElement;
    if (mode === 'system') root.removeAttribute('data-theme');
    else root.setAttribute('data-theme', mode);
    // Keep the browser/status bar colour in line with a manually chosen theme.
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      const metaScheme = (meta.getAttribute('media') || '').indexOf('dark') !== -1 ? 'dark' : 'light';
      meta.setAttribute('content', THEME_COLORS[mode === 'system' ? metaScheme : mode]);
    });
  }

  function boot() {
    app.theme = storage().loadTheme();
    applyTheme(app.theme);
    ui().init(app);
    storage().onSaveError(() => ui().showToast('Speichern fehlgeschlagen — Speicher voll oder blockiert.'));
    bindPersistenceFlush();
    bindSystemThemeWatch();

    const loaded = storage().loadSession();
    ui().renderWelcome({ hasSession: Boolean(loaded.session) });
    if (loaded.discarded) {
      ui().showToast('Gespeichertes Spiel war ungültig oder veraltet und wurde gelöscht.');
    }
    registerSW();
  }

  function bindPersistenceFlush() {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') storage().flushPending();
    });
    window.addEventListener('pagehide', () => storage().flushPending());
  }

  function bindSystemThemeWatch() {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (app.theme === 'system' && app.tab === 'verlauf' && app.session) ui().renderActiveTab();
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else if (typeof mq.addListener === 'function') mq.addListener(onChange);
  }

  function registerSW() {
    if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
    window.addEventListener('load', () => {
      const hadController = Boolean(navigator.serviceWorker.controller);
      const offer = (worker) => ui().showUpdateBanner(() => worker.postMessage({ type: 'SKIP_WAITING' }));

      navigator.serviceWorker
        .register('sw.js')
        .then((reg) => {
          if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
          reg.addEventListener('updatefound', () => {
            const sw = reg.installing;
            if (!sw) return;
            sw.addEventListener('statechange', () => {
              if (sw.state === 'installed' && navigator.serviceWorker.controller) offer(sw);
            });
          });
        })
        .catch(() => {});

      let refreshing = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || refreshing) return;
        refreshing = true;
        storage().flushPending();
        window.location.reload();
      });
    });
  }

  global.Pz = global.Pz || {};
  global.Pz.app = app;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof globalThis !== 'undefined' ? globalThis : this);
