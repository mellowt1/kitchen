// Screenshot baselines for this app's icon-heavy screens (Kit v2 icons). Compares each screen with
// test/icons-baseline/<name>.png and fails on a visible change; --update writes new baselines.
//   node scripts/icons-baseline.mjs            compare
//   node scripts/icons-baseline.mjs --update   accept the current look as the baseline
// Deterministic: fixed clock, mocked data, fonts loaded, animations finished. 390x844 at DPR 3.
// Kitchen: app/ is served to the page by Playwright itself and the Worker is a mock (made-up code,
// made-up week), so nothing leaves this machine and no server is needed.
import { createRequire } from 'node:module';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(resolve(ROOT, 'package.json'));
const tryReq = (m) => { for (const p of [ROOT, resolve(ROOT, '../morning'), resolve(ROOT, '../kitchen'), resolve(ROOT, '../todo')]) { try { return createRequire(resolve(p, 'package.json'))(m); } catch {} } throw new Error('cannot find ' + m); };
const { chromium } = tryReq('playwright');
const { PNG } = tryReq('pngjs');
const UPDATE = process.argv.includes('--update');
const DIR = resolve(ROOT, 'test/icons-baseline');
mkdirSync(resolve(DIR, '_diff'), { recursive: true });

// A pixel counts as changed when a channel moves more than 24/255; a screen fails past 0.1 %.
const THRESH = 24, MAX = 0.001;
function compare(name, buf) {
  const file = resolve(DIR, name + '.png');
  if (UPDATE || !existsSync(file)) { writeFileSync(file, buf); return { name, status: UPDATE ? 'updated' : 'new baseline' }; }
  const a = PNG.sync.read(readFileSync(file)), b = PNG.sync.read(buf);
  if (a.width !== b.width || a.height !== b.height) return { name, status: 'FAIL', why: `size ${b.width}x${b.height} vs ${a.width}x${a.height}` };
  const d = new PNG({ width: a.width, height: a.height });
  let n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const diff = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    const hit = diff > THRESH; if (hit) n++;
    d.data[i] = hit ? 255 : b.data[i] * 0.3; d.data[i + 1] = hit ? 0 : b.data[i + 1] * 0.3; d.data[i + 2] = hit ? 80 : b.data[i + 2] * 0.3; d.data[i + 3] = 255;
  }
  const share = n / (a.width * a.height);
  if (share > MAX) { writeFileSync(resolve(DIR, '_diff', name + '.png'), PNG.sync.write(d)); return { name, status: 'FAIL', why: `${(share * 100).toFixed(2)} % of pixels changed (diff in test/icons-baseline/_diff/)` }; }
  return { name, status: 'ok', why: n ? `${n} px within tolerance` : '' };
}

// ---- fill in for this app ----
// A made-up week: Wednesday 7 October 2026, 17:00 in Amsterdam, tonight's dinner has timers.
const NOW = new Date('2026-10-07T17:00:00+02:00');
const CODE = 'iconsbaseline000'; // made up, for this mock only
const ORIGIN = 'http://localhost:8099'; // never reached: the route below answers from app/
const API = 'http://localhost:8788'; // never reached: the mock answers
const APP_DIR = resolve(ROOT, 'app');
const WEEK = '2026-W41';
function seed() {
  const t = Date.UTC(2026, 9, 1);
  const r = (id, title, time, veg, ings, steps = []) => ({ type: 'recipe', id, title, servings: 2, time, veg, notes: '', steps, updatedAt: t,
    ingredients: ings.map(([qty, unit, item, aisle]) => ({ qty, unit, item, aisle })) });
  const day = (d, who, kind, recipeId, text = '') => ({ type: 'day', id: `${WEEK}:${d}:${who}:dinner`, kind, recipeId, text, servings: 2, updatedAt: t });
  return [
    r('kimchijj', 'Kimchi Jjigae (Kimchi Stew)', '40 min', false,
      [[300, 'g', 'kimchi', 'fridge'], [1, 'block', 'tofu', 'fridge'], [200, 'g', 'rice', 'pasta'], [1, 'tbsp', 'gochugaru', 'spices']],
      ['Fry the kimchi for 3 min.', 'Add water and the gochugaru, simmer 15 minutes.', 'Add the tofu and cook the rice.']),
    r('lomo', 'Lomo Saltado (Peruvian Beef Stir-Fry)', '35 min', false,
      [[400, 'g', 'beef sirloin', 'meat'], [1, '', 'red onion', 'produce'], [2, 'tbsp', 'soy sauce', 'tins']]),
    r('parm', 'Aubergine Parmigiana', '1 hr 10 min', true,
      [[2, '', 'aubergine', 'produce'], [125, 'g', 'mozzarella', 'fridge'], [400, 'g', 'chopped tomatoes', 'tins']]),
    r('shakshuka', 'Shakshuka', '25 min', true, [[4, '', 'eggs', 'fridge'], [1, '', 'red pepper', 'produce']]),
    r('secocarne', 'Seco de Carne (Ecuadorian Beef Stew)', '2 hr', false, [[800, 'g', 'riblappen', 'meat'], [3, 'cloves', 'garlic', 'produce']]),
    day('mon', 'paul', 'recipe', 'secocarne'), day('tue', 'paul', 'recipe', 'shakshuka'), day('wed', 'paul', 'recipe', 'kimchijj'),
    day('fri', 'paul', 'recipe', 'lomo'), day('sat', 'paul', 'recipe', 'parm'), day('sun', 'paul', 'pizza', null), day('sun', 'olivia', 'pizza', null),
  ];
}
// The Worker, mocked: GET gives the items, POST applies the ops as they come.
function mockApi() {
  const items = new Map(seed().map((i) => [i.type + ':' + i.id, structuredClone(i)]));
  let rev = 1;
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
  const send = (route, status, data) => route.fulfill({ status, headers: cors, contentType: 'application/json', body: JSON.stringify(data) });
  const updated = NOW.toISOString();
  return async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const m = /^\/api\/kitchen\/([^/]+)(\/ops)?$/.exec(new URL(req.url()).pathname);
    if (!m || m[1] !== CODE) return send(route, 404, { error: 'not found' });
    if (req.method() === 'GET' && !m[2]) return send(route, 200, { items: [...items.values()], rev, updated });
    const body = JSON.parse(req.postData() || '{}');
    for (const { op, type, item } of body.ops || []) {
      if (!item || !item.id) continue;
      if (op === 'upsert') items.set(type + ':' + item.id, { ...item, type }); else items.delete(type + ':' + item.id);
    }
    rev++;
    return send(route, 200, { rev, updated, items: [...items.values()], rejected: [] });
  };
}
// open(browser) -> page at the app with mocked data and a fixed clock.
async function open(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, locale: 'en-GB', timezoneId: 'Europe/Amsterdam', reducedMotion: 'no-preference' });
  await ctx.clock.setFixedTime(NOW);
  const api = mockApi();
  await ctx.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.origin === API) return api(route);
    if (u.origin === ORIGIN && u.pathname.startsWith('/kitchen/')) {
      let p = u.pathname.slice('/kitchen/'.length) || 'index.html';
      if (p.endsWith('/')) p += 'index.html';
      const file = resolve(APP_DIR, p);
      if (file.startsWith(APP_DIR) && existsSync(file)) return route.fulfill({ path: file, headers: { 'Cache-Control': 'no-store' } });
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('page error: ' + e.message));
  await page.goto(`${ORIGIN}/kitchen/?c=${CODE}&api=${encodeURIComponent(API)}`);
  await page.waitForSelector('#days .day');
  await page.waitForTimeout(900); // the tickets drop onto the rail
  return page;
}
const tab = async (page, name) => { await page.click(`.tab[data-tab="${name}"]`); await page.waitForTimeout(500); };
const openRecipe = async (page) => {
  await tab(page, 'recipes');
  await page.locator('[data-recipe="kimchijj"]').first().click();
  await page.waitForSelector('#recipeView .rcard');
  await page.waitForTimeout(500);
  await page.locator('.tmr').first().click(); // a running timer (the clock stands still, so it shows 3:00)
  await page.waitForTimeout(400);
};
// Shopping, ticked through: every Got these? line had, every aisle line got.
const getAll = async (page) => {
  await tab(page, 'shop');
  for (let i = 0; i < 120 && !(await page.locator('.alldone').count()); i++) {
    const have = page.locator('.sline.home:not(.have) [data-have]:not(.on)').first();
    const stick = page.locator('.stick[aria-checked="false"]').first();
    const next = page.locator('[data-tgo="1"]:not([disabled])');
    if (await have.count()) await have.click();
    else if (await stick.count()) await stick.click();
    else if (await next.count()) await next.click();
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(900);
};
// Each screen: a name and how to get there from a fresh page.
const SCREENS = [
  // The rail: tabs, week arrows, tonight's cooked ring, a plus on each empty day, the cart on the total.
  { name: 'week', go: async () => {} },
  // Got these?: the pantry mark, Have and Need on every line (one Have on, one Need on), aisle arrows,
  // and + open, so the add field's own + shows too.
  { name: 'shop-home', go: async (page) => {
    await tab(page, 'shop');
    await page.locator('.sline.home [data-have]').first().click();
    await page.locator('.sline.home [data-need]').nth(1).click();
    await page.click('#addOpen');
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.waitForTimeout(400);
  } },
  // Everything got: the big tick and Untick all.
  { name: 'shop-done', go: async (page) => { await getAll(page); await page.evaluate(() => scrollTo(0, 0)); } },
  // Everything got, back on the Week: the total ticket's cart and its tick, and the rail above it.
  { name: 'week-total', go: async (page) => {
    await getAll(page);
    await tab(page, 'week');
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(400);
  } },
  // The recipe from Recipes: back, Plan it, Edit, servings stepper, person, clock, timers, Cook.
  { name: 'recipe', go: openRecipe },
  // Cook: close, the running timer pinned up top, a timer pill in the step.
  { name: 'cook', go: async (page) => {
    await openRecipe(page);
    await page.click('[data-cook]');
    await page.waitForSelector('#cook:not([hidden]) .cook-page');
    await page.waitForTimeout(500);
    await page.locator('#cook .tmr').first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(700); // the step pages snap
  } },
  // The book as a list: List / Flip through, +, search, the vegetarian leaf.
  { name: 'book', go: async (page) => { await tab(page, 'recipes'); } },
  // Dough: the size and count steppers, and the add-topping button.
  { name: 'dough', go: async (page) => {
    await tab(page, 'dough');
    await page.evaluate(() => scrollBy(0, document.getElementById('dSize').getBoundingClientRect().top - 160));
    await page.waitForTimeout(400);
  } },
];
// ------------------------------

const browser = await chromium.launch();
const results = [];
for (const s of SCREENS) {
  const page = await open(browser);
  await s.go(page);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);
  results.push(compare(s.name, await page.screenshot({ animations: 'disabled', caret: 'hide' })));
  await page.context().close();
}
await browser.close();
for (const r of results) console.log(`${r.status.padEnd(12)} ${r.name} ${r.why || ''}`);
const bad = results.filter((r) => r.status === 'FAIL').length;
console.log(bad ? `${bad} screen(s) changed` : 'icon screens match their baselines');
process.exit(bad ? 1 : 0);
