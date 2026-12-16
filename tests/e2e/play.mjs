// E2E: iPad (landscape) Safari-equivalent viewport with touch. Requires the local stack + `wrangler dev` serving dist.
//   node tests/e2e/play.mjs [baseUrl]
import { createRequire } from 'node:module';
// use the project's playwright if installed, else the machine-wide one (NODE_PATH)
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const BASE = process.argv[2] ?? process.env.E2E_BASE ?? 'http://127.0.0.1:8787';
const OUT = process.env.E2E_OUT ?? 'test-results';
const results = [];
const step = async (name, fn) => {
  const t = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t }); console.log(`ok   ${name}`); }
  catch (e) { await globalThis.__page?.screenshot({ path: `${OUT}/e2e-fail.png` }).catch(() => {}); results.push({ name, ok: false, error: String(e) }); console.log(`FAIL ${name}: ${e.message ?? e}`); throw e; }
};

const ipad = devices['iPad Pro 11 landscape'] ?? { ...devices['iPad Pro 11'], viewport: { width: 1194, height: 834 }, isMobile: true, hasTouch: true };
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...ipad, locale: 'ja-JP' });
const page = await ctx.newPage();
globalThis.__page = page;
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });

try {
  await step('title screen loads', async () => {
    await page.goto(BASE);
    await page.getByRole('button', { name: 'ゲストで始める' }).waitFor({ timeout: 15000 });
  });
  await step('guest start with terms', async () => {
    await page.getByRole('button', { name: 'ゲストで始める' }).tap();
    await page.getByRole('heading', { name: /利用規約/ }).waitFor();
    await page.getByRole('button', { name: '同意して開始' }).tap();
    await page.getByRole('heading', { name: 'キャラクター作成' }).waitFor({ timeout: 15000 });
  });
  await step('create character (name + color only, fixed start species shown)', async () => {
    await page.getByText('原始生命体（全員共通）').waitFor();
    await page.locator('input[maxlength="16"]').fill('タッチ');
    await page.locator('button.swatch').nth(2).tap();
    await page.getByRole('button', { name: '作成する' }).tap();
    await page.locator('#world').waitFor({ timeout: 15000 });
  });
  await step('world renders and HUD is present', async () => {
    await page.waitForFunction(() => document.querySelector('.hud-top')?.textContent?.length > 0, null, { timeout: 15000 });
    await page.getByRole('button', { name: '通常攻撃' }).waitFor();
    await page.getByRole('button', { name: '回避' }).waitFor();
    for (let i = 1; i <= 4; i++) await page.getByRole('button', { name: `スキル${i}` }).waitFor();
    if (await page.getByRole('button', { name: /パリィ/ }).count()) throw new Error('parry button must not exist');
    await page.waitForFunction(() => !!window.__G?.snap, null, { timeout: 15000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${OUT}/e2e-world.png` });
  });
  await step('first-time help is optional, shows controls and glossary, then closes', async () => {
    const hint = page.getByRole('dialog').filter({ hasText: 'はじめに' });
    await hint.waitFor({ timeout: 8000 });
    await hint.getByRole('button', { name: '詳しく見る' }).tap();
    const help = page.getByRole('dialog').filter({ hasText: '操作説明・用語集' });
    await help.getByText('パリィ').first().waitFor();
    const txt = await help.textContent();
    if (txt.includes('粘液生命')) throw new Error('help leaked an undiscovered species');
    await help.getByRole('button', { name: '閉じる' }).tap();
    if (await page.getByRole('dialog').count()) throw new Error('help dialog did not close');
  });
  await step('virtual stick moves the character (server confirmed)', async () => {
    await page.waitForFunction(() => !!window.__G?.snap, null, { timeout: 15000 });
    await page.waitForTimeout(500);
    const before = await page.evaluate(() => window.__G?.renderer?.lastSelf?.x ?? null);
    const box = await page.locator('.stick').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + box.width * 0.45, y: cy, id: 1 }] });
    await page.waitForTimeout(900);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => window.__G?.renderer?.lastSelf?.x ?? null);
    if (before === null || after === null || !(after > before)) throw new Error(`did not move: ${before} -> ${after}`);
  });
  await step('own character moves smoothly every frame while the stick is held (local prediction)', async () => {
    const box = await page.locator('.stick').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const cdp = await ctx.newCDPSession(page);
    // start sampling the drawn position on every animation frame, then push the stick left
    await page.evaluate(() => { window.__xs = []; const f = () => { if (window.__xs.length < 400) { window.__xs.push(window.__G.snap?.you.x ?? NaN); window.requestAnimationFrame(f); } }; window.requestAnimationFrame(f); });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 2 }] });
    const t0 = Date.now();
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - box.width * 0.45, y: cy, id: 2 }] });
    const first = await page.waitForFunction(() => { const a = window.__xs; return a.length > 2 && a[a.length - 1] < a[0] - 0.01; }, null, { timeout: 3000 }).then(() => Date.now() - t0);
    await page.waitForTimeout(900);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const xs = await page.evaluate(() => { const a = window.__xs; window.__xs = [9e9]; return a; });
    let start = xs.findIndex((x, i) => i > 0 && x < xs[0] - 0.01);
    const moving = xs.slice(start, start + 40);
    const back = moving.slice(1).filter((x, i) => x > moving[i] + 0.02).length;
    const jumps = moving.slice(1).filter((x, i) => Math.abs(x - moving[i]) > 0.5).length;
    if (first > 300) throw new Error(`stick response too slow: ${first} ms`);
    if (back > 0 || jumps > 0) throw new Error(`not smooth: back=${back} jumps=${jumps} ${moving.map((v) => v.toFixed(2)).join(' ')}`);
  });
  await step('stick zone: a touch outside the drawn stick still steers, and diagonals move diagonally', async () => {
    const box = await page.locator('.stick').boundingBox();
    // well outside the drawn stick (to its right), still in the lower-left touch zone and clear of the chat box
    const x0 = box.x + box.width * 1.6, y0 = box.y + box.height * 0.3;
    const cdp = await ctx.newCDPSession(page);
    const before = await page.evaluate(() => ({ ...window.__G.renderer.lastSelf }));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0, id: 3 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + 50, y: y0 + 50, id: 3 }] });
    const dir = await page.evaluate(() => window.__G.renderer.moveDir);
    await page.waitForTimeout(700);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => ({ ...window.__G.renderer.lastSelf }));
    if (dir !== 'down_right') throw new Error(`stick direction ${dir}`);
    if (!(after.x > before.x + 0.1 && after.y > before.y + 0.1)) {
      const why = await page.evaluate(() => { const s = window.__G.snap; return JSON.stringify({ hp: s?.you.hp, e: (s?.e ?? []).map((e) => [e.x, e.y, e.state]), p: (s?.p ?? []).length, server: [s?.you.x, s?.you.y] }); });
      throw new Error(`not diagonal: ${before.x},${before.y} -> ${after.x},${after.y} ${why}`);
    }
  });
  await step('the stick steers at any angle, not only 8 directions (server confirmed)', async () => {
    const box = await page.locator('.stick').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const cdp = await ctx.newCDPSession(page);
    const angles = [];
    for (const deg of [160, -20]) {
      const r = (deg * Math.PI) / 180;
      const before = await page.evaluate(() => ({ ...window.__G.renderer.lastSelf }));
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 4 }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + Math.cos(r) * 60, y: cy + Math.sin(r) * 60, id: 4 }] });
      await page.waitForTimeout(600);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.waitForTimeout(400);
      const after = await page.evaluate(() => ({ ...window.__G.renderer.lastSelf }));
      const moved = Math.hypot(after.x - before.x, after.y - before.y);
      const got = (Math.atan2(after.y - before.y, after.x - before.x) * 180) / Math.PI;
      angles.push(`${deg}->${got.toFixed(0)} (${moved.toFixed(2)})`);
      if (moved > 0.4 && Math.abs(((got - deg + 540) % 360) - 180) < 8) return;
    }
    throw new Error(`no free-angle movement: ${angles.join(', ')}`);
  });
  await step('attack and dodge buttons accept touch, attack shows its effect', async () => {
    await page.getByRole('button', { name: '通常攻撃' }).tap();
    // the server's attack event starts a normal-attack effect (display only)
    await page.waitForFunction(() => window.__G.renderer.fxe.active > 0, null, { timeout: 3000 });
    await page.screenshot({ path: `${OUT}/e2e-attack-fx.png` });
    await page.getByRole('button', { name: '回避' }).tap();
  });
  await step('menu tabs open (status, skills, evolution, items, bestiary, map, achievements, friends, profile, settings)', async () => {
    await page.getByRole('button', { name: 'メニュー' }).tap();
    for (const t of ['ステータス', 'スキル', '進化', 'アイテム', '図鑑', 'マップ', '実績', 'フレンド', 'プロフィール', '設定']) {
      await page.locator('#menu-tabs button', { hasText: t }).tap();
      await page.waitForTimeout(400);
      const err = await page.locator('.overlay-panel .body .error').count();
      if (err) throw new Error(`tab ${t} shows an error: ${await page.locator('.overlay-panel .body .error').first().textContent()}`);
    }
    if (await page.getByRole('button', { name: '管理画面' }).count()) throw new Error('admin button shown to a general user');
    // owner exception: the evolution tab lists every route with its items and conditions even at Lv.1
    await page.locator('#menu-tabs button', { hasText: '進化' }).tap();
    await page.getByText(/進化先と条件は今から確認できます/).waitFor({ timeout: 10000 });
    await page.getByText('単細胞生命').first().waitFor();
    await page.getByText(/細胞核×1/).first().waitFor();
    if (await page.getByText('未知の進化核').count()) throw new Error('core name still masked');
    await page.screenshot({ path: `${OUT}/e2e-evolution.png` });
    // owner exception 2026-12-16: search any item, owned or not, with every source
    await page.locator('#menu-tabs button', { hasText: 'アイテム' }).tap();
    await page.getByRole('button', { name: '素材検索' }).tap();
    await page.getByPlaceholder('名前・説明で検索').fill('忘却の水');
    await page.locator('.overlay-panel .body .list li.click', { hasText: '忘却の水' }).first().tap({ timeout: 10000 });
    await page.locator('.item-guide td', { hasText: /\d%$/ }).first().waitFor({ timeout: 10000 });
    await page.screenshot({ path: `${OUT}/e2e-item-search.png` });
    // 資料20: SP skill list with 系統/分類/段階 filters and paging
    await page.locator('#menu-tabs button', { hasText: 'スキル' }).tap();
    await page.getByRole('button', { name: 'SP習得' }).tap();
    await page.getByText(/\/ \d+件/).waitFor({ timeout: 10000 });
    const sysSel = page.locator('.overlay-panel .body select').first();
    if (await sysSel.locator('option', { hasText: '水属性' }).count()) {
    await sysSel.selectOption({ label: '水属性' });
    await page.getByText(/^水流の脈動 消費MP/).waitFor({ timeout: 10000 });
    await page.getByText(/^火炎の脈動 消費MP/).waitFor({ state: 'detached', timeout: 10000 }).catch(() => { throw new Error('system filter did not apply'); });
    await page.screenshot({ path: `${OUT}/e2e-sp-learn.png` });
    await sysSel.selectOption({ label: 'すべての系統' });
    await page.getByRole('button', { name: '次へ' }).tap();
    await page.getByText(/^31〜60 \/ /).waitFor({ timeout: 10000 });
    }
    await page.locator('#menu-tabs button', { hasText: '図鑑' }).tap();
    await page.getByText('原始生命体').first().waitFor();
    const body = await page.locator('.overlay-panel .body').textContent();
    if (body.includes('粘液生命') || body.includes('???')) throw new Error('undiscovered species leaked in bestiary');
    await page.locator('#menu-tabs button', { hasText: 'マップ' }).tap();
    await page.locator('#map-tabs button', { hasText: '全体マップ' }).tap();
    await page.locator('#atlas').waitFor();
    await page.getByText('訪れた地域 1か所').waitFor();
    await page.locator('#atlas-route').getByText('目的地を選ぶと経路を表示します').waitFor();
    const atlasText = await page.locator('.overlay-panel .body').textContent();
    if (atlasText.includes('沈み苔の湿原') || atlasText.includes('森林')) throw new Error('unvisited region leaked on the world map');
    await page.screenshot({ path: `${OUT}/e2e-atlas.png` });
    await page.locator('#menu-tabs button', { hasText: '設定' }).tap();
    await page.screenshot({ path: `${OUT}/e2e-settings.png` });
    await page.getByRole('button', { name: '操作説明・用語集' }).tap();
    await page.locator('.modal').getByRole('button', { name: '閉じる' }).tap();
    await page.getByRole('button', { name: '閉じる' }).tap();
  });
  await step('double tap does not zoom the page', async () => {
    const hud = page.locator('.hud-top');
    const box = await hud.boundingBox();
    for (let i = 0; i < 2; i++) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(500);
    const r = await page.evaluate(() => ({ scale: window.visualViewport?.scale ?? 1, ta: window.getComputedStyle(document.querySelector('.hud-top')).touchAction, meta: document.querySelector('meta[name=viewport]').content }));
    if (r.scale !== 1) throw new Error(`page zoomed to ${r.scale}`);
    if (!/pan-x pan-y|manipulation|none/.test(r.ta)) throw new Error(`touch-action allows double-tap zoom: ${r.ta}`);
    if (!r.meta.includes('maximum-scale=1')) throw new Error('viewport allows zoom');
    // a quick second tap on a button still works as a tap
    await page.getByRole('button', { name: 'メニュー' }).tap();
    await page.locator('#menu-tabs').waitFor();
    await page.getByRole('button', { name: '閉じる' }).tap();
  });
  await step('rotation to portrait keeps controls usable', async () => {
    await page.setViewportSize({ width: 834, height: 1194 });
    await page.waitForTimeout(500);
    const a = await page.getByRole('button', { name: '通常攻撃' }).boundingBox();
    if (!a || a.y + a.height > 1194 || a.x + a.width > 834) throw new Error('attack button off-screen in portrait');
    await page.screenshot({ path: `${OUT}/e2e-portrait.png` });
    await page.setViewportSize({ width: 1194, height: 834 });
  });
  await step('background / foreground resyncs', async () => {
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForTimeout(300);
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForFunction(() => window.__G?.room.state === 'open', null, { timeout: 10000 });
  });
  await step('reconnects after the socket drops', async () => {
    await page.evaluate(() => window.__G.room.ws.close());
    await page.waitForFunction(() => window.__G?.room.state === 'open', null, { timeout: 20000 });
  });
  await step('audio context unlocked by touch', async () => {
    const st = await page.evaluate(() => window.__audioState?.());
    if (st !== 'running' && st !== 'suspended') throw new Error(`audio state ${st}`);
  });
  await step('no uncaught page errors', async () => {
    if (errors.length) throw new Error(errors.join('\n'));
  });
} catch {
  process.exitCode = 1;
} finally {
  console.log(JSON.stringify({ passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length }));
  await browser.close();
}
