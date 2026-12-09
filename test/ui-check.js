'use strict';
// Browser check: drives the real app in headless Chrome/Chromium over the DevTools protocol.
// Usage: CHROME=/path/to/chrome node test/ui-check.js   (optional: SCREENSHOTS=dir, UI_TMP=dir)
// Needs Node 22+ (global WebSocket). Not part of `node --test` because it needs a browser.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const CHROME = process.env.CHROME;
const SHOTS = process.env.SCREENSHOTS || null;
if (!CHROME) {
  console.error('Set CHROME to a Chrome/Chromium binary, e.g. CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"');
  process.exit(2);
}
if (typeof WebSocket !== 'function') {
  console.error('Needs Node 22+ (global WebSocket).');
  process.exit(2);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(label, ok, detail) {
  if (!ok) failures += 1;
  console.log((ok ? 'ok   ' : 'FAIL ') + label + (detail !== undefined && !ok ? '  → ' + JSON.stringify(detail) : ''));
}

async function main() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(ROOT, path.normalize(p));
    if (!f.startsWith(ROOT)) return res.writeHead(403).end();
    fs.readFile(f, (e, d) => (e ? res.writeHead(404).end() : res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }).end(d)));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  const profile = fs.mkdtempSync(path.join(process.env.UI_TMP || os.tmpdir(), 'pz-ui-'));
  const chrome = spawn(CHROME, ['--headless', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', 'about:blank']);
  const exited = new Promise((r) => chrome.on('exit', r));
  const cleanup = async () => {
    chrome.kill();
    server.close();
    await Promise.race([exited, sleep(3000)]);
    try {
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    } catch (e) {
      // leftover temp profile is harmless
    }
  };
  const timer = setTimeout(async () => {
    console.error('Timed out');
    await cleanup();
    process.exit(1);
  }, 120000);

  try {
    const wsUrl = await new Promise((resolve) => chrome.stderr.on('data', (d) => {
      const m = String(d).match(/ws:\/\/\S+/);
      if (m) resolve(m[0]);
    }));
    const target = await (await fetch('http://127.0.0.1:' + new URL(wsUrl).port + '/json/new?about:blank', { method: 'PUT' })).json();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    const pending = new Map();
    const pageErrors = [];
    let id = 0;
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) {
        const p = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message));
        else p.resolve(m.result);
      } else if (m.method === 'Runtime.exceptionThrown') {
        pageErrors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
      } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
        pageErrors.push(m.params.args.map((a) => a.value || a.description).join(' '));
      }
    };
    await new Promise((r) => (ws.onopen = r));
    const send = (method, params) => new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params: params || {} }));
    });
    const ev = async (body) => {
      const r = await send('Runtime.evaluate', { expression: '(async()=>{' + body + '})()', awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    let touch = false;
    const center = (sel) => ev('const el=document.querySelector(' + JSON.stringify(sel) + '); if(!el) return null; el.scrollIntoView({block:"nearest"}); const r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};');
    async function tap(sel) {
      const p = await center(sel);
      if (!p) throw new Error('not found: ' + sel);
      if (touch) {
        await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
        await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...p });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...p, button: 'left', clickCount: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...p, button: 'left', clickCount: 1 });
      }
      await sleep(60);
    }
    async function type(sel, text) {
      await ev('const el=document.querySelector(' + JSON.stringify(sel) + '); el.focus(); el.value = ""; return true;');
      await send('Input.insertText', { text });
    }
    async function viewport(width, height, mobile) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile });
      touch = mobile;
      await send('Emulation.setTouchEmulationEnabled', mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
    }
    async function waitForApp() {
      for (let i = 0; i < 50; i += 1) {
        await sleep(100);
        try {
          if (await ev('return Boolean(window.Pz && Pz.app && document.readyState === "complete" && document.querySelector("#btn-new"))')) return;
        } catch (e) {
          // page still loading
        }
      }
      throw new Error('app did not load');
    }
    // Load, then clear storage and reload: the previous page may save its game while unloading.
    async function freshLoad() {
      await send('Page.navigate', { url: base });
      await waitForApp();
      await ev('localStorage.clear(); location.reload(); return true');
      await sleep(200);
      await waitForApp();
    }
    async function shot(name) {
      if (!SHOTS) return;
      fs.mkdirSync(SHOTS, { recursive: true });
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(SHOTS, name + '.png'), Buffer.from(r.data, 'base64'));
    }
    const session = () => ev('return Pz.app.session && JSON.parse(JSON.stringify(Pz.app.session))');
    const fillHands = (count) => ev('const S=Pz.state; for(let i=0;i<' + count + ';i++){const r=S.nextRound(Pz.app.session); Pz.app.addHand({dealer:r.dealer,active:r.active,winners:[r.active[0],r.active[2]],baseN:1+i%5,bock:r.bock});} Pz.ui.hideToast(); return Pz.app.session.hands.length;');

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setBypassServiceWorker', { bypass: true });

    // Each section runs even if an earlier one failed, so one problem can't hide others.
    async function section(name, fn) {
      try {
        await fn();
      } catch (e) {
        check(name + ' (section crashed)', false, String(e.message || e));
      }
    }

    // ---- Setup through the UI ----
    await section('Setup through the UI', async () => {
      for (const mode of ['mouse', 'touch']) {
        await viewport(390, 844, mode === 'touch');
        await freshLoad();
        await tap('#btn-new');
        await tap('#btn-add-player');
        await tap('#btn-add-player');
        const names = ['Anna', 'Bernd', 'Clara', 'Dieter', 'Elif', 'Frank'];
        for (let i = 0; i < 6; i += 1) await type('#name-list .name-row:nth-of-type(' + (i + 1) + ') input[type=text]', names[i]);
        await tap('#name-list .name-row:nth-of-type(3) input[type=radio]');
        if (mode === 'mouse') await shot('setup-390x844');
        await tap('#btn-start');
        const s = await session();
        check(`[${mode}] setup: 6 players, Clara deals first`, s && s.players.length === 6 && s.players.find((p) => p.id === s.firstDealer).name === 'Clara');
        const sub = await ev('return document.querySelector(".table-meta .sub").textContent');
        check(`[${mode}] table shows next dealer and who sits out`, /Geber Clara · Aussetzen: Clara, Frank/.test(sub), sub);

        // ---- Typed N, then a single tap on "Eintragen" ----
        await tap('#btn-new-hand');
        await tap('#win-row [data-win]:not([disabled])');
        await tap('#win-row [data-win]:not([disabled]):not([aria-pressed="true"])');
        await type('#n-input', '12');
        if (mode === 'mouse') await shot('sheet-390x844');
        const winVisible = await ev('const r=document.querySelector("#win-row").getBoundingClientRect(), a=document.querySelector(".sheet-panel .sheet-actions").getBoundingClientRect(); return r.bottom <= a.top;');
        check(`[${mode}] winner row is visible without scrolling`, winVisible);
        await tap('#sheet-save');
        const after = await session();
        const open = await ev('return document.querySelector("#hand-sheet").open');
        check(`[${mode}] typed N=12 and one tap on Eintragen saves the hand`, after.hands.length === 1 && after.hands[0].baseN === 12 && !open, { hands: after.hands.length, open });
      }
    });

    // ---- Undo, edit with a different line-up, Neues Spiel → Zurück ----
    await section('Undo, edit with a different line-up, Neues Spiel → Zurück', async () => {
      await tap('#btn-undo');
      check('Rückgängig removes the hand again', (await session()).hands.length === 0);
      await fillHands(2);
      await tap('#row-edit-0');
      const editTitle = await ev('return document.querySelector("#sheet-title").textContent');
      check('tapping a row opens it for editing', editTitle === 'Runde 1 bearbeiten', editTitle);
      const before = await session();
      const nextDealerBefore = await ev('return Pz.state.nextDealer(Pz.app.session)');
      const satOut = before.hands[0].active.length === 4 ? before.players.map((p) => p.id).filter((x) => !before.hands[0].active.includes(x)) : [];
      await tap('#lineup summary');
      await tap('#sit-row [data-sit="' + satOut[1] + '"]'); // the opposite player now plays …
      const invalidMsg = await ev('return [document.querySelector("#preview").textContent, document.querySelector("#sheet-save").disabled]');
      check('one sitter too few: save disabled with a clear message', invalidMsg[1] === true && /Genau 4 Spieler/.test(invalidMsg[0]), invalidMsg);
      const newSitter = before.hands[0].active.find((x) => !before.hands[0].winners.includes(x));
      await tap('#sit-row [data-sit="' + newSitter + '"]'); // … and a loser sits out instead
      await tap('#sheet-save');
      const edited = await session();
      const nextDealerAfter = await ev('return Pz.state.nextDealer(Pz.app.session)');
      check('edited line-up is saved and the rotation is unchanged', !edited.hands[0].active.includes(newSitter) && edited.hands[0].active.includes(satOut[1]) && nextDealerAfter === nextDealerBefore, edited.hands[0]);
      await tap('#tab-statistik');
      await tap('#btn-new-game');
      await tap('#btn-back');
      check('Neues Spiel → Zurück returns to the running game', (await session()).hands.length === 2 && (await ev('return !document.querySelector("#tabbar").hidden')));
    });

    // ---- Layout with six players ----
    await section('Layout with six players', async () => {
      await ev('Pz.app.startGame(["Anna","Bernd","Clara","Dieter","Elif","Frank"], 2); return true');
      for (const [w, h] of [[360, 640], [375, 667], [390, 844], [1024, 768]]) {
        await viewport(w, h, w < 600);
        await ev('Pz.app.setTab("tabelle"); return true');
        await fillHands(13);
        await ev('Pz.app.addBockRound(); Pz.ui.hideToast(); return true');
        await sleep(100);
        const m = await ev(`
          const sc=document.querySelector('.table-scroll'), r=(el)=>el.getBoundingClientRect();
          // Measure cells: only cells are sticky, the <tr> keeps its unscrolled position.
          const heads=[...document.querySelectorAll('thead th')], tot=document.querySelector('tfoot td'), btn=document.querySelector('#btn-new-hand'), bar=document.querySelector('#tabbar');
          const lastRow=[...document.querySelectorAll('tbody tr')].pop().querySelector('td');
          const cut=[...document.querySelectorAll('tbody td, tfoot td')].filter(td=>td.scrollWidth>td.clientWidth+1).map(td=>td.textContent);
          return {sideways: sc.scrollWidth>sc.clientWidth+1, headsInside: heads.every(th=>r(th).right<=r(sc).right+1),
            totalsAboveButton: r(tot).bottom<=r(btn).top, totalsVisible: r(tot).top>=r(sc).top && r(tot).bottom<=r(sc).bottom+1,
            buttonAboveTabbar: r(btn).bottom<=r(bar).top, tabbarOnScreen: r(bar).bottom<=innerHeight+1,
            lastHandVisible: r(lastRow).bottom<=r(tot).top+1 && r(lastRow).top>=r(document.querySelector('thead th')).bottom-1, cut};`);
        check(`[${w}x${h}] all 6 players fit without sideways scrolling`, !m.sideways && m.headsInside, m);
        check(`[${w}x${h}] totals row visible and not covered`, m.totalsVisible && m.totalsAboveButton && m.buttonAboveTabbar && m.tabbarOnScreen, m);
        check(`[${w}x${h}] newest hand fully visible above the totals`, m.lastHandVisible, m);
        check(`[${w}x${h}] no score is cut off`, m.cut.length === 0, m.cut);
        await shot('table-' + w + 'x' + h);
        await ev('Pz.ui.openHandSheet(); return true');
        const save = await ev('const r=document.querySelector("#sheet-save").getBoundingClientRect(), w=document.querySelector("#win-row").getBoundingClientRect(), a=document.querySelector(".sheet-panel .sheet-actions").getBoundingClientRect(); return {top:r.top,bottom:r.bottom,h:innerHeight,winBottom:w.bottom,actionsTop:a.top};');
        check(`[${w}x${h}] "Eintragen" and the winner row are on screen when the sheet opens`, save.top >= 0 && save.bottom <= save.h + 1 && save.winBottom <= save.actionsTop, save);
        if (w === 360) await shot('sheet-360x640');
        await ev('document.querySelector("#hand-sheet").close(); return true');
      }
      await ev('document.documentElement.setAttribute("data-theme","dark"); return true');
      await shot('table-dark-1024x768');
      await ev('document.documentElement.removeAttribute("data-theme"); return true');
    });

    // ---- Toast and update banner ----
    await section('Toast and update banner', async () => {
      await viewport(375, 667, true);
      await fillHands(1);
      await ev('const S=Pz.state; const r=S.nextRound(Pz.app.session); Pz.app.addHand({dealer:r.dealer,active:r.active,winners:[r.active[1]],baseN:2,bock:r.bock}); return true');
      const overlap = await ev('const a=document.querySelector("#toast").getBoundingClientRect(), b=document.querySelector("tfoot td").getBoundingClientRect(); return !document.querySelector("#toast").hidden && a.bottom>b.top && a.top<b.bottom;');
      check('the toast does not cover the totals row', overlap === false);
      await shot('toast-375x667');
      await ev('Pz.ui.showUpdateBanner(()=>{}); Pz.ui.showToast("Runde eingetragen"); return true');
      await sleep(3500);
      check('update banner stays visible after other messages', await ev('return !document.querySelector("#update-banner").hidden'));
    });

    // ---- Graph ----
    await section('Graph', async () => {
      await ev('Pz.app.startGame(["A","B","C","D"],0); const S=Pz.state; for(let i=0;i<3;i++){const r=S.nextRound(Pz.app.session); Pz.app.addHand({dealer:r.dealer,active:r.active,winners:[r.active[0],r.active[1]],baseN:0,bock:false});} Pz.app.setTab("verlauf"); return true');
      const labels = await ev('return [...document.querySelectorAll(".graph-svg text.axis-label[text-anchor=end]")].map(t=>t.textContent)');
      check('graph y-axis labels are whole numbers', labels.length > 0 && labels.every((t) => /^−?\d+$/.test(t)), labels);
      const legend = await ev('return [...document.querySelectorAll(".graph-legend svg line")].map(l=>l.getAttribute("stroke-dasharray"))');
      check('graph legend shows each line style', legend.length === 4 && new Set(legend).size === 4, legend);
      await shot('graph-375x667');
    });

    check('no errors in the page', pageErrors.length === 0, pageErrors);
  } finally {
    clearTimeout(timer);
    await cleanup();
  }
  console.log(failures ? failures + ' check(s) failed' : 'All browser checks passed');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
