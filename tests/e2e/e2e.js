// End-to-end checks in headless Chromium, with a fake microphone (synthetic claps every 0.5 s)
// and a mock Gitea API. Run through run-e2e.sh, which starts the servers.
// Usage: node e2e.js CLAPS.wav MOCK_LOG
// The fake claps have a fixed phase, so tests check counts, timing and data, not grades.
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const S = require('../../js/scoring.js');

const APP = process.env.APP_URL || 'http://127.0.0.1:8765/';
const MOCK_API = process.env.MOCK_API || 'http://127.0.0.1:8766/api/v1';
const [WAV, MOCK_LOG] = process.argv.slice(2);
const VERSION = /'([^']+)'/.exec(fs.readFileSync(path.join(__dirname, '../../js/version.js'), 'utf8'))[1];
const CALIBRATED = { latency: 0, spread: 0, threshold: 0.2, floor: 0.02 };
const MIC_ARGS = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + WAV];

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log('ok   ' + name); } catch (e) { failures += 1; console.log('FAIL ' + name + ' - ' + e.message); }
}

// A page with the given stored state. The UI language is French: assertions use French strings.
async function open(browser, { settings, calibration = CALIBRATED, mic = true } = {}) {
  const ctx = await browser.newContext({ locale: 'fr-FR', permissions: mic ? ['microphone'] : [], viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(APP);
  await page.evaluate(([s, c]) => {
    if (s) localStorage.setItem('rt.settings', JSON.stringify(s));
    if (c) localStorage.setItem('rt.calibration', JSON.stringify(c));
  }, [settings, calibration]);
  await page.reload();
  return page;
}

const history = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('rt.history') || '[]'));
async function runOnce(page) {
  await page.click('#go');
  await page.waitForSelector('#result:not([hidden])', { timeout: 40000 });
}

(async () => {
  const browser = await chromium.launch({ args: MIC_ARGS });

  await check('page renders, shows its version, no script error', async () => {
    const page = await open(browser);
    assert.strictEqual(await page.title(), 'Auguste');
    assert.strictEqual(await page.textContent('#version'), 'v' + VERSION);
    assert.ok(await page.locator('#score svg').count() === 1);
    assert.deepStrictEqual(page.errors, []);
    await page.context().close();
  });

  let detected = null;
  await check('claps are detected at the clap rate, raw data regrades identically', async () => {
    const page = await open(browser, { settings: { exercise: 'step:1:0', tempo: 120, metro: 'all' } });
    await runOnce(page);
    const [run] = await history(page);
    detected = run;
    // 16 beats at 120 = 8 s; the fake mic claps every 0.5 s.
    assert.ok(run.raw.claps.length >= 15 && run.raw.claps.length <= 17, 'claps ' + run.raw.claps.length);
    assert.ok(Math.abs(run.tempo - 120) < 1.5, 'tempo ' + run.tempo);
    assert.strictEqual(run.appVersion, VERSION);
    assert.strictEqual(S.rescore(run).percent, run.percent);
    assert.deepStrictEqual(page.errors, []);
    await page.context().close();
  });

  await check('diagnostic tests impose their metronome over a saved setting', async () => {
    const page = await open(browser, { settings: { exercise: 'step:0:0', metro: 'all' } });
    assert.strictEqual(await page.inputValue('#metro'), 'fade');
    assert.ok(await page.isDisabled('#metro'));
    await page.selectOption('#exercise', 'step:1:1');
    assert.ok(!(await page.isDisabled('#metro')));
    await page.context().close();
  });

  await check('count-in counts up 1 to 4, the run lasts exactly its beats', async () => {
    const page = await open(browser, { settings: { exercise: 'step:0:0', tempo: 120 } });
    await page.evaluate(() => {
      window.__log = [];
      const t0 = performance.now();
      const rec = (what, el) => new MutationObserver(() => window.__log.push([performance.now() - t0, what, el.textContent]))
        .observe(el, { childList: true, characterData: true, subtree: true });
      rec('live', document.getElementById('live-text'));
      rec('button', document.getElementById('go'));
    });
    await runOnce(page);
    const log = await page.evaluate(() => window.__log);
    const texts = [...new Set(log.filter((e) => e[1] === 'live').map((e) => e[2]))];
    assert.deepStrictEqual(texts.filter((t) => /^Écoute \d/.test(t)), ['Écoute 1', 'Écoute 2', 'Écoute 3', 'Écoute 4']);
    const clap = log.find((e) => e[2] === 'Frappe !');
    const end = log.find((e) => e[1] === 'button' && e[2] === 'Démarrer');
    const length = end[0] - clap[0];
    assert.ok(length > 7900 && length < 8400, 'run length ' + Math.round(length) + ' ms, expected 16 beats = 8000 ms');
    await page.context().close();
  });

  await check('sync: two runs in a row both reach the server; a revoked key is reported', async () => {
    const page = await open(browser, { settings: { exercise: 'step:1:0', tempo: 160, metro: 'all' } });
    const cfg = Buffer.from(JSON.stringify({ kind: 'gitea', api: MOCK_API, repo: 'me/data', token: 'good' })).toString('base64url');
    await page.evaluate((c) => { location.hash = 'sync=' + c; }, cfg);
    await page.waitForFunction(() => /Connecté/.test(document.getElementById('sync-feedback').textContent), null, { timeout: 10000 });
    const sent = () => (fs.existsSync(MOCK_LOG) ? fs.readFileSync(MOCK_LOG, 'utf8').split('\n').filter((l) => l.startsWith('runs/')).length : 0);
    const before = sent();
    for (let i = 0; i < 2; i += 1) {
      await page.evaluate(() => { document.getElementById('result-sync').textContent = ''; });
      await runOnce(page);
      await page.waitForFunction(() => /Envoy|Non envoy/.test(document.getElementById('result-sync').textContent), null, { timeout: 10000 });
      assert.match(await page.textContent('#result-sync'), /^Envoyé/);
    }
    assert.strictEqual(sent() - before, 2, 'files received by the server');
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('rt.sync')); s.token = 'bad'; localStorage.setItem('rt.sync', JSON.stringify(s));
      const h = JSON.parse(localStorage.getItem('rt.history')); h[0].synced = false; localStorage.setItem('rt.history', JSON.stringify(h));
    });
    await page.reload();
    await page.evaluate(() => { document.getElementById('sync-panel').open = true; });
    await page.click('#sync-now');
    await page.waitForFunction(() => /clé refusée/.test(document.getElementById('sync-feedback').textContent), null, { timeout: 10000 });
    await page.context().close();
  });

  await check('backup restores into a fresh phone without duplicates', async () => {
    assert.ok(detected, 'needs the detection test');
    const page = await open(browser, { calibration: null });
    const file = path.join(path.dirname(MOCK_LOG), 'backup.json');
    fs.writeFileSync(file, JSON.stringify({ app: 'auguste', format: 1, history: [detected], lessons: [] }));
    await page.setInputFiles('#import-json', file);
    await page.waitForFunction(() => /restauré/.test(document.getElementById('export-status').textContent));
    await page.setInputFiles('#import-json', file);
    await page.waitForFunction(() => /0 passage\(s\) restauré/.test(document.getElementById('export-status').textContent));
    assert.strictEqual((await history(page)).length, 1);
    await page.context().close();
  });

  await check('installable (Chrome reports no installability error)', async () => {
    const page = await open(browser);
    await page.evaluate(() => navigator.serviceWorker.ready);
    const cdp = await page.context().newCDPSession(page);
    const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors');
    assert.deepStrictEqual(installabilityErrors, []);
    await page.context().close();
  });
  await browser.close();

  await check('listen only works without microphone, records and sends nothing', async () => {
    const plain = await chromium.launch();
    const page = await open(plain, { settings: { exercise: 'step:1:1', tempo: 160 }, calibration: null, mic: false });
    const writes = [];
    page.on('request', (r) => { if (r.method() !== 'GET') writes.push(r.url()); });
    await page.check('#listen');
    assert.strictEqual(await page.textContent('#go'), 'Écouter');
    await page.click('#go');
    await page.waitForFunction(() => /Écoute terminée/.test(document.getElementById('live-text').textContent), null, { timeout: 30000 });
    assert.strictEqual((await history(page)).length, 0);
    assert.deepStrictEqual(writes, []);
    await page.reload();
    assert.ok(!(await page.isChecked('#listen')), 'unticked at each launch');
    await plain.close();
  });

  console.log(failures ? failures + ' check(s) failed' : 'all checks passed');
  process.exit(failures ? 1 : 0);
})();
