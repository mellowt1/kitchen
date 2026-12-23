// Walks the whole app in Chromium and WebKit with a made-up kitchen: every screen, a recipe cooked to
// the end, the form, the dough, small and large screens, offline, and two phones on one kitchen.
// Nothing leaves this machine: app/ is served here and the Worker is a mock that uses the real
// Worker's own checks (../todo/worker/src/kitchen.js has to be next to this repo).
//   npm run walk                        everything, about a minute
//   node scripts/walk.mjs cr,320        only these parts: cr wk 320 short pc offline two
//   node scripts/walk.mjs --backup=<paul-hub.json>   the same on the kitchen in a local backup
// Screenshots go to verify-shots/ (gitignored: with --backup they show his own recipes).
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanBatch } from '../../todo/worker/src/kitchen.js';

// Playwright from here, or from the main checkout when this is a worktree beside it.
const { chromium, webkit } = (() => { for (const p of ['../', '../../kitchen/']) { try { return createRequire(new URL(p + 'package.json', import.meta.url))('playwright'); } catch { /* next */ } } throw new Error('npm install first'); })();
const APP = fileURLToPath(new URL('../app', import.meta.url));
const OUT = fileURLToPath(new URL('../verify-shots/', import.meta.url));
const CODE = 'devkitchen000001'; // made up
mkdirSync(OUT, { recursive: true });
const backup = (process.argv.find((x) => x.startsWith('--backup=')) || '').slice(9);

// Made-up recipes. Those with a photo's id show it, the others get a drawn plate.
const made = (id, title, time, ings, steps) => ({ type: 'recipe', id, title, servings: 1, time, veg: false, notes: '', steps, updatedAt: 1,
  ingredients: ings.map(([qty, unit, item, aisle = 'other']) => ({ qty, unit, item, aisle })) });
const MADE = [
  made('PHOTO0', 'Beef and Rice Bowl', '20 min', [[113, 'g', 'beef, sliced very thin', 'meat'], [57, 'g', 'onion, thinly sliced', 'produce'], [60, 'ml', 'stock'], [22, 'ml', 'soy sauce'], [6, 'g', 'sugar'], [250, 'g', 'cooked rice', 'pasta'], [null, '', 'pickled ginger, optional']],
    ['Freeze the beef 30 minutes, then slice it very thin.', 'Put the stock, soy sauce and sugar in a cold pan.', 'Scatter the onion into the pan.', 'Lay the beef on top.', 'Cover and cook 3 to 4 minutes.', 'Serve over the rice.']),
  made('PHOTO1', 'Shakshuka', '25 min', [[4, '', 'eggs', 'dairy'], [1, 'tin', 'chopped tomatoes', 'tins'], [1, '', 'red pepper', 'produce']], ['Soften the pepper.', 'Add the tomatoes, simmer 10 minutes.', 'Crack in the eggs, cover until set.']),
  made('PHOTO2', 'Aubergine Parmigiana Ecuatoriano', '1 h 10 min', [[2, '', 'aubergines', 'produce'], [125, 'g', 'mozzarella', 'dairy']], ['Fry the aubergines.', 'Bake with the mozzarella 40 minutes.']),
  made('devtraybake1', 'Chicken Traybake with Potatoes and Lemon', '50 min', [[8, '', 'chicken thighs', 'meat'], [800, 'g', 'potatoes', 'produce'], [2, '', 'lemons', 'produce']], ['Heat the oven to 200 °C.', 'Roast everything 45 minutes.']),
  made('PHOTO3', 'Overnight Pork', '45 min', [[500, 'g', 'pork belly', 'meat'], [30, 'ml', 'soy sauce']], ['Marinate the pork in the soy sauce overnight.', 'Roast 45 minutes.']),
  made('devnotime001', 'Green Beans', '', [[200, 'g', 'green beans', 'produce']], ['Boil the green beans until tender.']),
  made('PHOTO4', 'Flammkuchen Dough', '30 min', [[200, 'g', 'flour', 'baking'], [100, 'ml', 'water']], ['Knead the flour and water 10 minutes.']),
];
const holder = {};
new Function('self', readFileSync(join(APP, 'logic.js'), 'utf8') + readFileSync(join(APP, 'plates.js'), 'utf8'))(holder);
const photos = Object.keys(holder.KitchenPlates.PHOTOS).filter((x) => x !== 'pizza');
for (const r of MADE) r.id = r.id.replace(/^PHOTO(\d)$/, (m, n) => photos[n]);
function kitchen() {
  const cooked = (at, r) => ({ type: 'day', id: at + ':paul:dinner', kind: 'recipe', recipeId: r.id, text: '', servings: 1, updatedAt: 1 });
  if (!backup) return [...MADE, cooked('2026-W48:mon', MADE[0]), cooked('2026-W48:tue', MADE[3]), cooked('2026-W49:mon', MADE[0])];
  const v = JSON.parse(readFileSync(backup, 'utf8')).values['backup:kitchen'];
  return (typeof v === 'string' ? JSON.parse(v) : v).items.concat(MADE.map((r) => ({ ...r, id: 'walk' + r.id.slice(4) })));
}
const seed = kitchen(), RECIPES = seed.filter((x) => x.type === 'recipe').length;

const bad = [], ok = (w, c, g = '') => { if (!c) bad.push(w + ' ' + g); console.log(c ? 'ok  ' : 'FAIL', w, c ? '' : g); };
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.webmanifest': 'application/json' };
const srv = createServer((q, s) => { const f = join(APP, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html')); if (!existsSync(f)) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'content-type': TYPES[extname(f)] || 'text/plain' }); s.end(readFileSync(f)); });
await new Promise((r) => srv.listen(0, r)); const PORT = srv.address().port;
function hub() {
  const items = new Map(seed.map((i) => [i.type + ':' + i.id, structuredClone(i)])), rejected = [], ops = []; let rev = 1;
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' }, send = (r, d) => r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(d) });
  return { items, rejected, ops, async handle(r) { const q = r.request(); if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors }); if (/views/.test(q.url())) return send(r, {}); if (q.method() === 'GET') { const s = new URL(q.url()).searchParams.get('since'); return send(r, Number(s) === rev ? { unchanged: true, rev } : { items: [...items.values()], rev }); } const b = JSON.parse(q.postData()), c = cleanBatch(b, Date.now()); for (const i of c.rejected || []) rejected.push(b.ops[i]); for (const { op, type, item } of c.ops || []) { ops.push(op + ' ' + type + ' ' + item.id); if (op === 'upsert') items.set(type + ':' + item.id, item); else items.delete(type + ':' + item.id); } rev++; return send(r, { rev, items: [...items.values()], rejected: c.rejected || [] }); } };
}
const open = async (b, w, h, o = {}) => { const { sw, hash = '', hub: shared, ...oo } = o, c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1.5, serviceWorkers: sw ? 'allow' : 'block', ...oo }), p = await c.newPage(), H = shared || hub(), net = { off: false }; p.setDefaultTimeout(6000); p.on('pageerror', (e) => bad.push('page: ' + e.message)); p.on('console', (m) => { if (m.type() === 'error' && !net.off) bad.push('console ' + w + (sw ? ' sw' : '') + ': ' + m.text().slice(0, 90) + ' ' + m.location().url); }); await c.route('http://localhost:8788/**', (r) => (net.off ? r.abort('internetdisconnected') : H.handle(r))); await p.goto(`http://localhost:${PORT}/?c=${CODE}&api=http://localhost:8788${sw ? '&sw=1' : ''}${hash}`); await p.waitForSelector('.dish'); await p.waitForTimeout(400); return { p, H, c, off: async (v) => { net.off = v; await c.setOffline(v); } }; };
const shot = async (p, n, full) => { await p.waitForTimeout(400); await p.screenshot({ path: OUT + 'book-' + n + '.png', fullPage: full }); };
const sound = async (p, n) => { const r = await p.evaluate(async () => {
  const vis = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; }, im = [...document.querySelectorAll('.plate img')].filter(vis); im.forEach((i) => { i.loading = 'eager'; }); await Promise.all(im.map((i) => i.decode().catch(() => {})));
  const t = [...document.querySelectorAll('button, input, textarea, [role=button]')].filter((e) => vis(e) && !e.closest('.toast'));
  const under = [...document.querySelectorAll('.strip')].filter(vis).filter((s) => { const n = s.querySelector('.strip-name'), pl = s.querySelector('.peek .plate:not([style]), .slice'), g = document.createRange(); g.selectNodeContents(n); const ps = [...s.querySelectorAll('.plate')].filter(vis); return pl && ps.length && g.getBoundingClientRect().right > Math.min(...ps.map((x) => x.getBoundingClientRect().left)); }).map((s) => s.textContent.trim().slice(0, 24)); const split = [...document.querySelectorAll('.dish > span:last-child')].filter(vis).filter((s) => { const t = s.firstChild, g = document.createRange(); let at = 0; return t.textContent.split(/(\s+)/).some((w) => { g.setStart(t, at); g.setEnd(t, at += w.length); return w.trim() && new Set([...g.getClientRects()].map((r) => Math.round(r.top))).size > 1; }); }).map((s) => s.textContent);
  return { under, split, wide: document.documentElement.scrollWidth - innerWidth, cut: [...t, ...document.querySelectorAll('h1, h2, b')].filter(vis).filter((e) => { const b = e.getBoundingClientRect(); return b.right > innerWidth + 1 || b.left < -1; }).map((e) => e.textContent.slice(0, 20)), oval: [...document.querySelectorAll('.plate')].filter(vis).filter((e) => { const b = e.getBoundingClientRect(); return Math.abs(b.width - b.height) > 1; }).length, photos: im.filter((i) => !i.naturalWidth).length,
    small: t.filter((e) => { const b = (e.type === 'checkbox' ? e.closest('label') : e).getBoundingClientRect(); return b.height < 43.5 || b.width < 39.5; }).map((e) => (e.getAttribute('aria-label') || e.textContent || e.id).slice(0, 24) + ' ' + Math.round(e.getBoundingClientRect().width) + 'x' + Math.round(e.getBoundingClientRect().height)), broken: [...document.querySelectorAll('.half h1')].filter(vis).filter((h) => { const w = h.textContent.split(' ').length, l = Math.round(h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight)); return l > w; }).map((h) => h.textContent) }; });
  ok(n + ' fits', r.wide <= 0 && !r.cut.length, r.wide + ' ' + r.cut); ok(n + ' plates round, photos load', !r.oval && !r.photos, r.oval + '/' + r.photos); ok(n + ' targets', !r.small.length, r.small.join(' | ')); ok(n + ' no word broken', !r.broken.length && !r.split.length, r.broken.join() + r.split.join()); ok(n + ' names clear of the plates', !r.under.length, r.under.join(' | ')); };
async function phone(b, t) {
  const { p, H } = await open(b, 390, 844, { hasTouch: true, hash: '#week=next' }), txt = (s) => p.locator(s).textContent();
  await shot(p, t + 'home'); await sound(p, t + 'home'); ok(t + 'two tabs', await p.locator('.tab').count() === 2);
  await p.getByText('Up to 30 min').click(); await p.waitForTimeout(100); await shot(p, t + 'group'); await sound(p, t + 'group'); ok(t + 'one group open', await p.locator('.group').count() === 1 && await p.locator('.group .dish').count() > 0);
  await p.locator('[data-group="A to Z"]').click(); await p.waitForTimeout(350); ok(t + 'A to Z has every recipe', await p.locator('.dish').count() === RECIPES); ok(t + 'and starts in sight', await p.evaluate(() => { const y = document.querySelector('.group').getBoundingClientRect().top; return y > -2 && y < innerHeight; }));
  await p.locator('#findRecipe').fill('egg'); ok(t + 'finds by ingredient', await p.locator('.strip', { hasText: 'Shakshuka' }).count() === 1); await shot(p, t + 'find'); await p.locator('#findRecipe').fill('zzz'); ok(t + 'says when nothing is found', await p.locator('.none').count() === 1);
  await p.locator('#findRecipe').fill('beef and rice bowl'); await p.locator('.strip').first().click(); await shot(p, t + 'recipe'); await shot(p, t + 'recipe-full', true); await sound(p, t + 'recipe'); ok(t + 'time counts the freezer', /50 min/.test(await txt('#recipeView .when')));
  const a = await p.locator('.ings b').first().textContent(); await p.getByLabel('More servings').click(); ok(t + 'servings scale', await p.locator('.ings b').first().textContent() !== a); const kept = await txt('#recipeView .stepper output'); await p.locator('[data-ing]').first().click(); ok(t + 'an ingredient crosses off', await p.locator('[data-ing]').first().getAttribute('aria-pressed') === 'true'); await p.locator('[data-step]').nth(2).click(); ok(t + 'a step can be marked', await p.locator('.steps .at').count() === 1);
  await p.locator('[data-cook]').click(); await shot(p, t + 'cook0'); await sound(p, t + 'cook ready'); ok(t + 'starts with the ingredients', /get ready/.test(await txt('#cookTitle'))); const next = p.locator('#cookNext');
  await next.click(); await shot(p, t + 'cook1'); await sound(p, t + 'cook step'); const n0 = await p.locator('.piece.on').count(); await p.locator('[data-start]').first().click(); await p.waitForSelector('[data-stop]'); await next.click(); await next.click(); const n1 = await p.locator('.piece.on').count(); ok(t + 'the photo fills', n1 > n0, n0 + '>' + n1); await shot(p, t + 'cook3'); const at = await txt('#cookTitle');
  await p.locator('[data-cookx]').click(); await p.waitForTimeout(400); await shot(p, t + 'going'); ok(t + 'goes on when closed', /\d:\d\d/.test(await txt('#goingAt')) && /Continue/.test(await txt('[data-cook]')));
  await p.evaluate(() => { const c = JSON.parse(localStorage['kitchen.cook']); c.ends[0].at = Date.now() + 1500; localStorage['kitchen.cook'] = JSON.stringify(c); }); await p.addInitScript(() => { window.rang = 0; addEventListener('kitchen-chime', () => { window.rang++; }); }); await p.reload(); await p.waitForSelector('#going:not([hidden])'); await p.waitForTimeout(2300); ok(t + 'timer rings after a reload', await p.evaluate(() => window.rang) > 0 && /Time is up/.test(await txt('#goingAt')));
  await p.locator('#goingOpen').click(); ok(t + 'same step', await txt('#cookTitle') === at, await txt('#cookTitle')); await p.locator('[data-stop]').click(); ok(t + 'timer tapped away', await p.locator('[data-stop]').count() === 0); await p.locator('#cookPrev').click(); ok(t + 'one step back', /step 2/.test(await txt('#cookTitle')));
  while (!/^Done/.test(await next.textContent())) await next.click(); await shot(p, t + 'cook-end'); ok(t + 'whole photo at the end', await p.locator('.piece:not(.on)').count() === 0); await next.click(); await p.waitForTimeout(1600); ok(t + 'done is noted', H.ops.some((x) => /upsert tick .*\|c:/.test(x)) && /cooked/i.test(await txt('#toastText')), H.ops.join()); await shot(p, t + 'done'); ok(t + 'no cook left', await p.locator('#going').isHidden());
  // the form
  await p.locator('#newRecipe').click(); await shot(p, t + 'form', true); await sound(p, t + 'form'); await p.locator('#fTitle').fill('test soup'); await p.locator('.i-qty').first().fill('200'); await p.locator('.i-unit').first().fill('g'); await p.locator('.i-item').first().fill('carrot'); await p.locator('.i-qty').nth(1).fill('1'); await p.locator('.i-item').nth(1).fill('onion'); await p.locator('#fSteps').fill('Chop the carrot.\nBoil the onion 10 minutes.'); await p.locator('#recipeForm [type=submit]').click(); await p.waitForTimeout(1500);
  ok(t + 'a new recipe is saved', H.ops.some((x) => /upsert recipe/.test(x)) && await txt('#recipeView .half h1') === 'Test Soup'); ok(t + 'its plate is drawn', await p.locator('.big svg path').count() === 2); await shot(p, t + 'drawn'); await sound(p, t + 'drawn');
  await p.locator('[data-edit]').click(); await p.locator('#fTime').fill('20 min'); await p.locator('#cancelForm').click(); await p.locator('#toastUndo').click(); ok(t + 'cancel can be undone', await p.locator('#fTime').inputValue() === '20 min'); await p.locator('#recipeForm [type=submit]').click(); ok(t + 'edit saved', /20 min/.test(await txt('#recipeView .when')));
  await p.locator('[data-del]').click(); await p.locator('[data-delyes]').click(); await p.locator('#findRecipe').fill('test soup'); ok(t + 'deleted', await p.locator('.none').count() === 1); await p.locator('#toastUndo').click(); ok(t + 'undo brings it back', await p.locator('.strip').count() === 1); await p.locator('#findRecipe').fill('beef and rice bowl'); await p.locator('.strip').first().click(); ok(t + 'servings remembered', await txt('#recipeView .stepper output') === kept); await p.locator('[data-back]').click(); await p.locator('#findRecipe').fill('');
  await p.locator('.tab', { hasText: 'Dough' }).click(); await shot(p, t + 'dough'); await shot(p, t + 'dough-full', true); await sound(p, t + 'dough'); const w = await p.locator('.weigh b').first().textContent(); await p.getByLabel('More pizzas').click(); ok(t + 'dough scales', await p.locator('.weigh b').first().textContent() !== w); await p.locator('.night').nth(4).click(); ok(t + 'night picked', await p.locator('.night[aria-pressed=true]').count() === 1); await p.locator('[data-tweak=water]').click(); await p.getByLabel('More', { exact: true }).click(); ok(t + 'percentage changes', await p.locator('.pct.tweaked').count() === 1); await p.getByText('Thick').click(); await p.waitForTimeout(1300);
  ok(t + 'nothing refused by the Worker', !H.rejected.length, JSON.stringify(H.rejected).slice(0, 300)); await p.context().close();
}
const parts = (process.argv.slice(2).find((x) => !x.startsWith('--')) || 'cr,wk,320,short,pc,offline,two').split(','), [cr, wk] = await Promise.all([chromium.launch(), webkit.launch()]), safe = (n, f) => parts.includes(n) && f().catch((e) => bad.push(n + ' ' + e.message.slice(0, 400)));
await Promise.all([safe('cr', () => phone(cr, '')), safe('wk', () => phone(wk, 'wk-')),
  safe('320', async () => { const { p } = await open(cr, 320, 640); await sound(p, '320'); await shot(p, 's-home'); await p.locator('#findRecipe').fill('parmigiana'); await p.locator('.strip').first().click(); await sound(p, '320 recipe'); await shot(p, 's-recipe'); await p.locator('.tab', { hasText: 'Dough' }).click(); await sound(p, '320 dough'); }),
  safe('short', async () => { const { p } = await open(cr, 390, 664); await shot(p, 'short-home'); await p.locator('.dish').first().click(); await p.locator('[data-cook]').click(); await p.locator('#cookNext').click(); await shot(p, 'short-cook'); }),
  safe('pc', async () => { const { p } = await open(cr, 1280, 860); await sound(p, 'pc'); await shot(p, 'pc-home'); await p.locator('.dish').first().click(); await shot(p, 'pc-recipe'); await sound(p, 'pc recipe'); await p.locator('[data-cook]').click(); await p.locator('#cookNext').click(); await shot(p, 'pc-cook'); await p.keyboard.press('Escape'); await p.waitForTimeout(400); await p.locator('.tab', { hasText: 'Dough' }).click(); await shot(p, 'pc-dough'); }),
  safe('offline', async () => { const { p, off } = await open(cr, 390, 844, { sw: true }); await p.waitForFunction(() => navigator.serviceWorker.controller); let kept = 0; for (let k = 0; k < 40 && kept < 56; k++) { await p.waitForTimeout(500); kept = await p.evaluate(async () => (await (await caches.open('kitchen_plates-1')).keys()).length); } ok('all 56 photos kept', kept === 56, kept); await p.waitForTimeout(500); await off(true); await p.reload(); await p.waitForSelector('.dish'); await p.waitForTimeout(1500); const no = await p.evaluate(async () => { const im = [...document.querySelectorAll('.group img')]; im.forEach((i) => { i.loading = 'eager'; }); await Promise.all(im.map((i) => i.decode().catch(() => {}))); return im.filter((i) => !i.naturalWidth).map((i) => i.src.slice(-20)); }); ok('offline: opens with its photos', !no.length, no.join()); ok('offline: says so', /Offline/.test(await p.locator('#syncPill').textContent())); await shot(p, 'offline'); }),
  // Two phones: a new recipe shows on the other one; both change something while one is offline, nothing is lost.
  safe('two', async () => {
    const A = await open(cr, 390, 844), B = await open(cr, 390, 844, { hub: A.H });
    const until = async (f) => { for (let k = 0; k < 60; k++) { if (await f()) return true; await A.p.waitForTimeout(250); } return false; };
    const add = async (p, title) => { await p.locator('#newRecipe').click(); await p.locator('#fTitle').fill(title); await p.locator('.i-qty').first().fill('1'); await p.locator('.i-item').first().fill('leek'); await p.locator('#fSteps').fill('Boil the leek.'); await p.locator('#recipeForm [type=submit]').click(); await p.locator('[data-back]').click(); };
    const has = async (p, title) => { await p.locator('#findRecipe').fill(title); const n = await p.locator('.strip').count(); await p.locator('#findRecipe').fill(''); return n === 1; };
    await add(A.p, 'First Leek'); ok('two: a new recipe shows on the other phone', await until(() => has(B.p, 'First Leek')));
    await A.off(true); await add(A.p, 'Offline Leek'); await A.p.waitForTimeout(1300); ok('two: offline says what waits', /Offline, 1 change waiting/.test(await A.p.locator('#syncPill').textContent()), await A.p.locator('#syncPill').textContent());
    await add(B.p, 'Other Leek'); await B.p.waitForTimeout(1300); await A.off(false);
    ok('two: nothing is lost', await until(async () => await has(A.p, 'Other Leek') && await has(B.p, 'Offline Leek') && await has(A.p, 'Offline Leek')));
  })]);
await Promise.all([cr.close(), wk.close()]); srv.close(); console.log(bad.length ? 'BAD ' + bad.join('\n') : 'all good'); process.exit(bad.length ? 1 : 0);
