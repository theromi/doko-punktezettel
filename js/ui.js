(function (global) {
  'use strict';

  function state() {
    return global.Pz.state;
  }

  let app = null;
  let toastTimer = null;

  function $(sel, root) {
    return (root || document).querySelector(sel);
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function scoreClass(v) {
    if (v > 0) return 'pos';
    if (v < 0) return 'neg';
    return '';
  }

  function formatDecimal(v) {
    return String(Math.round(v * 10) / 10).replace('.', ',').replace('-', '−');
  }

  // ---- Setup of static parts ----

  function init(appApi) {
    app = appApi;
    const select = $('#theme-select');
    select.value = app.theme;
    select.addEventListener('change', () => app.setTheme(select.value));
    bindTabs();
    bindDialogDismiss($('#hand-sheet'));
    bindDialogDismiss($('#confirm-dialog'));
  }

  function syncThemeControl() {
    const select = $('#theme-select');
    if (select && select.value !== app.theme) select.value = app.theme;
  }

  function bindTabs() {
    const tabbar = $('#tabbar');
    tabbar.addEventListener('click', (e) => {
      const btn = e.target.closest('.tab');
      if (!btn) return;
      app.setTab(btn.dataset.tab);
      btn.focus();
    });
    tabbar.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const tabs = Array.from(tabbar.querySelectorAll('.tab'));
      const idx = tabs.indexOf(document.activeElement);
      if (idx === -1) return;
      e.preventDefault();
      const next = tabs[(idx + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      app.setTab(next.dataset.tab);
      next.focus();
    });
  }

  // Close on a click on the backdrop, but not when a drag started inside the panel.
  function bindDialogDismiss(dialog) {
    let downOnBackdrop = false;
    dialog.addEventListener('pointerdown', (ev) => {
      downOnBackdrop = ev.target === dialog;
    });
    dialog.addEventListener('click', (ev) => {
      if (ev.target === dialog && downOnBackdrop) dialog.close();
      downOnBackdrop = false;
    });
  }

  function showPlainScreen() {
    const screen = $('#screen');
    screen.className = 'screen no-tabs';
    screen.removeAttribute('role');
    screen.removeAttribute('aria-labelledby');
    $('#tabbar').hidden = true;
    return screen;
  }

  // ---- Welcome and setup ----

  function renderWelcome(opts) {
    hideToast();
    const S = state();
    const hasSession = opts.hasSession;
    const screen = showPlainScreen();
    screen.innerHTML =
      '<div class="welcome-card">' +
      '<h2>Punktezettel</h2>' +
      '<p class="lede">Doppelkopf-Punktezettel für ' + S.MIN_PLAYERS + ' bis ' + S.MAX_PLAYERS +
      ' Spieler. Gewinner antippen, Spielwert eintragen — der Rest ergibt sich.</p>' +
      '<div class="btn-row">' +
      (hasSession ? '<button type="button" class="btn btn-primary" id="btn-continue">Fortsetzen</button>' : '') +
      '<button type="button" class="btn' + (hasSession ? '' : ' btn-primary') + '" id="btn-new">Neues Spiel</button>' +
      '</div>' +
      '<p class="privacy">Bleibt auf dem Gerät, kein Konto, kein Server.</p>' +
      '</div>';
    if (hasSession) $('#btn-continue').addEventListener('click', () => app.continueGame());
    $('#btn-new').addEventListener('click', () => app.newGame('welcome'));
  }

  function makeNameRow(index, value, isDealer) {
    const S = state();
    const row = document.createElement('div');
    row.className = 'name-row';
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = S.MAX_NAME_LENGTH;
    input.autocomplete = 'off';
    input.placeholder = 'Spieler ' + (index + 1);
    input.setAttribute('aria-label', 'Name Spieler ' + (index + 1));
    input.value = value || '';
    const label = document.createElement('label');
    label.className = 'dealer-pick';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'first-dealer';
    radio.checked = Boolean(isDealer);
    radio.setAttribute('aria-label', 'Spieler ' + (index + 1) + ' gibt zuerst');
    const text = document.createElement('span');
    text.textContent = 'gibt zuerst';
    label.append(radio, text);
    row.append(input, label);
    return row;
  }

  function renderSetup(initialNames, opts) {
    hideToast();
    const S = state();
    const back = opts && opts.back === 'game' ? 'game' : 'welcome';
    const remembered = Array.isArray(initialNames) ? initialNames : [];
    const screen = showPlainScreen();
    screen.innerHTML =
      '<div class="setup-card">' +
      '<h2>Neues Spiel</h2>' +
      '<p class="lede">' + S.MIN_PLAYERS + ' bis ' + S.MAX_PLAYERS + ' Namen in Sitzreihenfolge (im Uhrzeigersinn). ' +
      'Markiere, wer zuerst gibt — danach geht das Geben reihum. Bei 5 Spielern setzt der Geber aus, ' +
      'bei 6 der Geber und wer ihm gegenübersitzt.</p>' +
      '<fieldset class="name-list" id="name-list"><legend class="visually-hidden">Spieler und erster Geber</legend></fieldset>' +
      '<div class="setup-tools">' +
      '<button type="button" class="btn btn-ghost" id="btn-add-player">+ Spieler</button>' +
      '<button type="button" class="btn btn-ghost" id="btn-clear-names">Namen leeren</button>' +
      '</div>' +
      '<p class="setup-error" id="setup-error" role="alert"></p>' +
      '<div class="btn-row">' +
      '<button type="button" class="btn btn-primary" id="btn-start">Spiel starten</button>' +
      '<button type="button" class="btn" id="btn-back">Zurück</button>' +
      '</div>' +
      '</div>';
    const list = $('#name-list');
    const addBtn = $('#btn-add-player');
    const rowCount = Math.min(S.MAX_PLAYERS, Math.max(4, remembered.length));
    for (let i = 0; i < rowCount; i += 1) list.appendChild(makeNameRow(i, remembered[i], i === 0));
    const rows = () => Array.from(list.querySelectorAll('.name-row'));
    addBtn.disabled = rowCount >= S.MAX_PLAYERS;

    addBtn.addEventListener('click', () => {
      const count = rows().length;
      if (count >= S.MAX_PLAYERS) return;
      list.appendChild(makeNameRow(count, '', false));
      addBtn.disabled = count + 1 >= S.MAX_PLAYERS;
      list.lastElementChild.querySelector('input[type="text"]').focus();
    });
    $('#btn-clear-names').addEventListener('click', () => {
      rows().forEach((row, i) => {
        row.querySelector('input[type="text"]').value = '';
        row.querySelector('input[type="radio"]').checked = i === 0;
      });
      list.querySelector('input[type="text"]').focus();
    });
    $('#btn-start').addEventListener('click', () => {
      const err = $('#setup-error');
      const all = rows();
      const names = all.map((row) => row.querySelector('input[type="text"]').value.trim());
      const filled = names.map((n, i) => (n ? i : -1)).filter((i) => i >= 0);
      if (filled.length < S.MIN_PLAYERS) {
        err.textContent = 'Bitte mindestens ' + S.MIN_PLAYERS + ' Namen eintragen.';
        return;
      }
      const dealerRow = all.findIndex((row) => row.querySelector('input[type="radio"]').checked);
      const dealerIndex = filled.indexOf(dealerRow);
      if (dealerIndex === -1) {
        err.textContent = 'Wer zuerst gibt, braucht einen Namen.';
        return;
      }
      err.textContent = '';
      const start = () => app.startGame(filled.map((i) => names[i]), dealerIndex);
      if (app.hasSavedGame()) {
        confirmDialog({
          title: 'Neues Spiel starten?',
          body: 'Das laufende Spiel wird dabei gelöscht.',
          confirmLabel: 'Starten',
          onConfirm: start,
        });
      } else {
        start();
      }
    });
    $('#btn-back').addEventListener('click', () => app.backFromSetup(back));
  }

  // ---- Game screens ----

  function renderGame() {
    renderActiveTab({ scroll: 'bottom' });
  }

  function syncTabs() {
    document.querySelectorAll('#tabbar .tab').forEach((btn) => {
      const active = btn.dataset.tab === app.tab;
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
    });
    syncThemeControl();
  }

  // opts.scroll: 'bottom' (default) or 'keep' (keep the table's scroll position).
  function renderActiveTab(opts) {
    if (!app.session) return;
    const scroll = opts && opts.scroll === 'keep' ? 'keep' : 'bottom';
    const screen = $('#screen');
    const focused = document.activeElement;
    const focusId = focused && focused.id && screen.contains(focused) ? focused.id : null;
    const oldScroller = screen.querySelector('.table-scroll');
    // Keep the position, unless the table was scrolled to the end: then stay at the end.
    const atEnd = !oldScroller || oldScroller.scrollTop + oldScroller.clientHeight >= oldScroller.scrollHeight - 2;
    const prevScroll = oldScroller && !atEnd ? oldScroller.scrollTop : null;

    $('#tabbar').hidden = false;
    syncTabs();
    screen.className = 'screen' + (app.tab === 'tabelle' ? ' is-table' : '');
    screen.setAttribute('role', 'tabpanel');
    screen.setAttribute('aria-labelledby', 'tab-' + app.tab);
    if (app.tab === 'tabelle') renderTable(screen, scroll === 'keep' ? prevScroll : null);
    else if (app.tab === 'verlauf') renderVerlauf(screen);
    else renderStatistik(screen);

    // Re-rendering replaces the buttons; keep keyboard focus where it was.
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) el.focus({ preventScroll: true });
    }
  }

  function playerName(players, id) {
    const p = players.find((x) => x.id === id);
    return p ? p.name : '';
  }

  function renderTable(screen, keepScrollTop) {
    const S = state();
    const session = app.session;
    const players = session.players;
    const hands = session.hands;
    const totals = S.totals(players, hands);
    const next = S.nextRound(session);
    const name = (id) => escapeHtml(playerName(players, id));

    let nextLine = 'Nächste Hand: Geber ' + name(next.dealer);
    if (next.sitters.length) nextLine += ' · Aussetzen: ' + next.sitters.map(name).join(', ');
    const bockLine =
      next.bockLeft > 0
        ? '<p class="sub"><span class="bock-badge">Bock</span> noch ' + next.bockLeft + ' ' +
          (next.bockLeft === 1 ? 'Hand' : 'Hände') + ' ×2</p>'
        : '';

    const head = players.map((p) => '<th scope="col" title="' + escapeHtml(p.name) + '">' + escapeHtml(p.name) + '</th>').join('');
    const rows = hands
      .map((hand, idx) => {
        const scores = S.scoreHand(hand);
        const cells = players
          .map((p) =>
            hand.active.includes(p.id)
              ? '<td class="' + scoreClass(scores[p.id]) + '">' + S.formatScore(scores[p.id]) + '</td>'
              : '<td class="pause"><span aria-hidden="true">–</span><span class="visually-hidden">setzt aus</span></td>'
          )
          .join('');
        const tags =
          (S.soloist(hand) ? '<abbr class="tag" title="Solo">S</abbr>' : '') +
          (hand.bock ? '<abbr class="tag" title="Bock ×2">B</abbr>' : '');
        return (
          '<tr data-hand-index="' + idx + '">' +
          '<th scope="row"><button type="button" class="row-edit" id="row-edit-' + idx + '" aria-label="Runde ' + (idx + 1) +
          ' bearbeiten">' + (idx + 1) + '</button>' + (tags ? '<span class="tags">' + tags + '</span>' : '') + '</th>' +
          cells +
          '</tr>'
        );
      })
      .join('');
    const empty = hands.length
      ? ''
      : '<tr class="empty-row"><td colspan="' + (players.length + 1) +
        '">Noch keine Hände. Eingetragene Runden lassen sich antippen und bearbeiten.</td></tr>';
    const totalCells = players
      .map((p) => '<td class="' + scoreClass(totals[p.id]) + '">' + S.formatScore(totals[p.id]) + '</td>')
      .join('');

    screen.innerHTML =
      '<div class="table-toolbar">' +
      '<div class="table-meta">' +
      '<h2>Tabelle</h2>' +
      '<p class="sub">' + hands.length + ' ' + (hands.length === 1 ? 'Hand' : 'Hände') + ' · ' + nextLine + '</p>' +
      bockLine +
      '</div>' +
      '<div class="toolbar-actions">' +
      '<button type="button" class="btn" id="btn-bock">+ Bockrunde</button>' +
      '<button type="button" class="btn" id="btn-undo"' + (app.canUndo() ? '' : ' disabled') + '>Rückgängig</button>' +
      '</div>' +
      '</div>' +
      '<div class="table-scroll">' +
      '<table class="sheet">' +
      '<colgroup><col class="col-hand">' + players.map(() => '<col>').join('') + '</colgroup>' +
      '<thead><tr><th scope="col">Nr.</th>' + head + '</tr></thead>' +
      '<tbody>' + rows + empty + '</tbody>' +
      '<tfoot><tr class="totals-row"><th scope="row"><span aria-hidden="true">Σ</span><span class="visually-hidden">Summe</span></th>' +
      totalCells + '</tr></tfoot>' +
      '</table>' +
      '</div>' +
      '<button type="button" class="btn btn-primary new-hand" id="btn-new-hand">Neue Runde</button>';

    const scroller = screen.querySelector('.table-scroll');
    scroller.scrollTop = typeof keepScrollTop === 'number' ? keepScrollTop : scroller.scrollHeight;
    $('#btn-bock').addEventListener('click', () => app.addBockRound());
    $('#btn-undo').addEventListener('click', () => app.undo());
    $('#btn-new-hand').addEventListener('click', () => openHandSheet());
    screen.querySelector('tbody').addEventListener('click', (ev) => {
      const tr = ev.target.closest('tr[data-hand-index]');
      if (tr) openHandSheet(Number(tr.dataset.handIndex));
    });
  }

  function renderVerlauf(screen) {
    screen.innerHTML = '<h2>Verlauf</h2><div id="graph-host"></div>';
    global.Pz.graph.renderGraph($('#graph-host'), app.session.players, app.session.hands);
  }

  function renderStatistik(screen) {
    const S = state();
    const body = S.stats(app.session.players, app.session.hands)
      .map((s) => {
        const q = s.gewinnquote == null ? '–' : Math.round(s.gewinnquote * 100) + '%';
        const avg = s.avgProHand == null ? '–' : formatDecimal(s.avgProHand);
        return (
          '<tr>' +
          '<th scope="row">' + escapeHtml(s.name) + '</th>' +
          '<td class="' + scoreClass(s.punkte) + '">' + S.formatScore(s.punkte) + '</td>' +
          '<td>' + s.handsPlayed + '</td>' +
          '<td>' + s.gewonnen + '</td>' +
          '<td>' + q + '</td>' +
          '<td>' + avg + '</td>' +
          '<td>' + s.solosGewonnen + '</td>' +
          '<td>' + s.solosVerloren + '</td>' +
          '</tr>'
        );
      })
      .join('');
    screen.innerHTML =
      '<h2>Statistik</h2>' +
      '<p class="lede">Gewinnquote = gewonnen / gespielt. Ø pro Hand ignoriert Pausen. Solo = einer gegen drei.</p>' +
      '<div class="stats-wrap">' +
      '<table class="stats">' +
      '<thead><tr>' +
      '<th scope="col">Spieler</th><th scope="col">Punkte</th><th scope="col">Hände</th><th scope="col">Gewonnen</th>' +
      '<th scope="col">Quote</th><th scope="col">Ø/Hand</th><th scope="col">Solo +</th><th scope="col">Solo −</th>' +
      '</tr></thead>' +
      '<tbody>' + body + '</tbody>' +
      '</table>' +
      '</div>' +
      '<div class="btn-row">' +
      '<button type="button" class="btn" id="btn-new-game">Neues Spiel …</button>' +
      '</div>' +
      '<p class="privacy">Bleibt auf dem Gerät, kein Konto, kein Server.</p>';
    $('#btn-new-game').addEventListener('click', () => app.newGame('game'));
  }

  // ---- Hand sheet ----
  // Built once per opening and then updated in place: replacing the markup while the user
  // interacts would swallow taps (e.g. the N field's change event firing on the way to "Eintragen").

  function openHandSheet(editIndex) {
    const S = state();
    const session = app.session;
    const players = session.players;
    const isEdit = Number.isInteger(editIndex) && editIndex >= 0 && editIndex < session.hands.length;
    const next = S.nextRound(session);
    const src = isEdit ? session.hands[editIndex] : null;
    const sitCount = players.length - S.activeCount(players.length);
    const st = {
      baseN: isEdit ? src.baseN : 1, // null while the N field holds an invalid value
      bock: isEdit ? src.bock : next.bock,
      dealer: isEdit ? src.dealer : next.dealer,
      sitters: new Set(isEdit ? players.filter((p) => !src.active.includes(p.id)).map((p) => p.id) : next.sitters),
      winners: new Set(isEdit ? src.winners : []),
    };

    const dialog = $('#hand-sheet');
    const chip = (attr, id, label, extra) =>
      '<button type="button" class="chip" ' + attr + '="' + escapeHtml(id) + '" aria-pressed="false">' + label + (extra || '') + '</button>';
    const nChips = [0, 1, 2, 3, 4, 5, 6].map((v) => chip('data-n', String(v), String(v))).join('');
    const sitRow =
      sitCount > 0
        ? '<span class="field-label" id="sit-label">Setzen aus <span class="field-hint">(' + sitCount + ')</span></span>' +
          '<div class="chip-row" id="sit-row" role="group" aria-labelledby="sit-label">' +
          players.map((p) => chip('data-sit', p.id, escapeHtml(p.name))).join('') +
          '</div>'
        : '';
    // Dealer and sitters rarely differ from the suggestion: keep them folded unless they do.
    const isDefaultLineup = (dealer, sitters) => {
      const def = S.defaultSitters(players, dealer);
      return def.length === sitters.size && def.every((id) => sitters.has(id));
    };
    const bockNote = !isEdit && next.bockLeft > 0 ? 'Bockrunde läuft: noch ' + next.bockLeft + ' ' + (next.bockLeft === 1 ? 'Hand' : 'Hände') : '';

    dialog.innerHTML =
      '<div class="sheet-panel">' +
      '<div class="sheet-header">' +
      '<h2 id="sheet-title">' + (isEdit ? 'Runde ' + (editIndex + 1) + ' bearbeiten' : 'Neue Runde') + '</h2>' +
      '<button type="button" class="btn btn-ghost" id="sheet-close">Schließen</button>' +
      '</div>' +
      '<span class="field-label" id="n-label">Spielwert N</span>' +
      '<p class="sheet-help">Ohne Bock: Re/Kontra und Sonderpunkte einrechnen, Bock unten wählen.</p>' +
      '<div class="chip-row" id="n-row" role="group" aria-labelledby="n-label">' +
      nChips +
      '<span class="stepper">' +
      '<button type="button" id="n-minus" aria-label="N verringern">−</button>' +
      '<input type="number" id="n-input" inputmode="numeric" min="0" max="' + S.MAX_N + '" step="1" aria-label="Spielwert N">' +
      '<button type="button" id="n-plus" aria-label="N erhöhen">+</button>' +
      '</span>' +
      '</div>' +
      '<div class="chip-row bock-row">' +
      '<button type="button" class="chip" id="bock-toggle" aria-pressed="false">Bock ×2</button>' +
      '<span class="field-hint">' + bockNote + '</span>' +
      '</div>' +
      '<span class="field-label" id="win-label">Gewinner antippen</span>' +
      '<div class="chip-row" id="win-row" role="group" aria-labelledby="win-label">' +
      players.map((p) => chip('data-win', p.id, escapeHtml(p.name), '<span class="chip-sub">setzt aus</span>')).join('') +
      '</div>' +
      '<div class="preview" id="preview" aria-live="polite"></div>' +
      '<details class="lineup" id="lineup"' + (isDefaultLineup(st.dealer, st.sitters) ? '' : ' open') + '>' +
      '<summary id="lineup-summary"></summary>' +
      '<div class="field-inline">' +
      '<label class="field-label" for="dealer-select">Geber</label>' +
      '<select id="dealer-select">' +
      players.map((p) => '<option value="' + escapeHtml(p.id) + '">' + escapeHtml(p.name) + '</option>').join('') +
      '</select>' +
      '</div>' +
      sitRow +
      '</details>' +
      '<div class="sheet-actions">' +
      (isEdit ? '<button type="button" class="btn btn-danger" id="sheet-delete">Löschen</button>' : '') +
      '<button type="button" class="btn" id="sheet-cancel">Abbrechen</button>' +
      '<button type="button" class="btn btn-primary" id="sheet-save">' + (isEdit ? 'Speichern' : 'Eintragen') + '</button>' +
      '</div>' +
      '</div>';

    const nInput = $('#n-input', dialog);
    nInput.value = String(st.baseN);

    function currentHand() {
      const active = players.filter((p) => !st.sitters.has(p.id)).map((p) => p.id);
      return {
        dealer: st.dealer,
        active,
        winners: active.filter((id) => st.winners.has(id)),
        baseN: st.baseN,
        bock: st.bock,
      };
    }

    function badges(hand) {
      const tags = [];
      if (S.soloist(hand)) tags.push('<span class="solo-badge">Solo</span>');
      if (hand.bock) tags.push('<span class="bock-badge">Bock ×2</span>');
      return tags.length ? '<div class="preview-badges">' + tags.join('') + '</div>' : '';
    }

    function update() {
      dialog.querySelectorAll('[data-n]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.n) === st.baseN)));
      $('#bock-toggle', dialog).setAttribute('aria-pressed', String(st.bock));
      $('#dealer-select', dialog).value = st.dealer;
      dialog.querySelectorAll('[data-sit]').forEach((b) => b.setAttribute('aria-pressed', String(st.sitters.has(b.dataset.sit))));
      dialog.querySelectorAll('[data-win]').forEach((b) => {
        const sitting = st.sitters.has(b.dataset.win);
        b.disabled = sitting;
        b.classList.toggle('is-paused', sitting);
        b.setAttribute('aria-pressed', String(!sitting && st.winners.has(b.dataset.win)));
      });
      const name = (id) => playerName(players, id);
      $('#lineup-summary', dialog).textContent =
        'Geber ' + name(st.dealer) + (sitCount > 0 ? ' · Aussetzen: ' + players.filter((p) => st.sitters.has(p.id)).map((p) => p.name).join(', ') : '');
      const hand = currentHand();
      const check = S.validateHand(session, hand);
      $('#sheet-save', dialog).disabled = !check.valid;
      const preview = $('#preview', dialog);
      if (check.valid) preview.innerHTML = badges(hand) + escapeHtml(S.formatPreview(players, hand));
      else preview.textContent = check.errors[0];
    }

    function setN(v) {
      st.baseN = Math.min(S.MAX_N, Math.max(0, v));
      nInput.value = String(st.baseN);
      update();
    }

    $('#n-row', dialog).addEventListener('click', (ev) => {
      const nChip = ev.target.closest('[data-n]');
      if (nChip) setN(Number(nChip.dataset.n));
      else if (ev.target.closest('#n-minus')) setN((st.baseN === null ? 1 : st.baseN) - 1);
      else if (ev.target.closest('#n-plus')) setN((st.baseN === null ? 0 : st.baseN) + 1);
    });
    nInput.addEventListener('input', () => {
      const raw = nInput.value.trim();
      const v = Number(raw);
      st.baseN = raw !== '' && Number.isInteger(v) && v >= 0 && v <= S.MAX_N ? v : null;
      update();
    });
    $('#bock-toggle', dialog).addEventListener('click', () => {
      st.bock = !st.bock;
      update();
    });
    $('#dealer-select', dialog).addEventListener('change', (ev) => {
      st.dealer = ev.target.value;
      st.sitters = new Set(S.defaultSitters(players, st.dealer));
      update();
    });
    if (sitCount > 0) {
      $('#sit-row', dialog).addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-sit]');
        if (!b) return;
        const id = b.dataset.sit;
        if (st.sitters.has(id)) {
          st.sitters.delete(id);
        } else {
          if (sitCount === 1) st.sitters.clear(); // with 5 players exactly one sits out: tapping moves it
          st.sitters.add(id);
        }
        update();
      });
    }
    $('#win-row', dialog).addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-win]');
      if (!b || b.disabled) return;
      const id = b.dataset.win;
      if (st.winners.has(id)) st.winners.delete(id);
      else st.winners.add(id);
      update();
    });

    $('#sheet-close', dialog).addEventListener('click', () => dialog.close());
    $('#sheet-cancel', dialog).addEventListener('click', () => dialog.close());
    if (isEdit) {
      $('#sheet-delete', dialog).addEventListener('click', () => {
        dialog.close();
        app.deleteHand(editIndex);
      });
    }
    $('#sheet-save', dialog).addEventListener('click', () => {
      const hand = currentHand();
      if (!S.validateHand(session, hand).valid) return;
      dialog.close();
      if (isEdit) app.updateHand(editIndex, hand);
      else app.addHand(hand);
    });

    update();
    if (!dialog.open) dialog.showModal();
    const first = dialog.querySelector('#n-row .chip[aria-pressed="true"]') || dialog.querySelector('#n-row .chip');
    if (first) first.focus();
  }

  // ---- Toast, update banner, confirm ----

  function showToast(message, opts) {
    opts = opts || {};
    const duration = opts.duration == null ? 3200 : opts.duration;
    const toast = $('#toast');
    toast.textContent = '';
    const text = document.createElement('span');
    text.textContent = message;
    toast.appendChild(text);
    if (opts.actionLabel && opts.onAction) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = opts.actionLabel;
      btn.addEventListener('click', () => {
        hideToast();
        opts.onAction();
      });
      toast.appendChild(btn);
    }
    toast.hidden = false;
    clearTimeout(toastTimer);
    if (duration > 0) toastTimer = setTimeout(hideToast, duration);
  }

  function hideToast() {
    clearTimeout(toastTimer);
    $('#toast').hidden = true;
  }

  // Separate from the toast so later messages can't hide it.
  function showUpdateBanner(onReload) {
    const bar = $('#update-banner');
    bar.textContent = '';
    const text = document.createElement('span');
    text.textContent = 'Neue Version verfügbar.';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn';
    btn.textContent = 'Neu laden';
    btn.addEventListener('click', () => {
      btn.disabled = true;
      onReload();
    });
    bar.append(text, btn);
    bar.hidden = false;
  }

  function confirmDialog(opts) {
    const dialog = $('#confirm-dialog');
    dialog.innerHTML =
      '<div class="confirm-panel">' +
      '<h2 id="confirm-title">' + escapeHtml(opts.title) + '</h2>' +
      '<p class="lede">' + escapeHtml(opts.body) + '</p>' +
      '<div class="sheet-actions">' +
      '<button type="button" class="btn" id="confirm-cancel">Abbrechen</button>' +
      '<button type="button" class="btn btn-primary" id="confirm-ok">' + escapeHtml(opts.confirmLabel) + '</button>' +
      '</div>' +
      '</div>';
    $('#confirm-cancel').addEventListener('click', () => dialog.close());
    $('#confirm-ok').addEventListener('click', () => {
      dialog.close();
      opts.onConfirm();
    });
    dialog.showModal();
  }

  const ui = {
    init,
    renderWelcome,
    renderSetup,
    renderGame,
    renderActiveTab,
    openHandSheet,
    showToast,
    hideToast,
    showUpdateBanner,
    syncTheme: syncThemeControl,
  };

  global.Pz = global.Pz || {};
  global.Pz.ui = ui;
  if (typeof module === 'object' && module.exports) module.exports = ui;
})(typeof globalThis !== 'undefined' ? globalThis : this);
