#!/usr/bin/env node
/* Kitchen tools for Claude Desktop (a local MCP server over stdio).
 *
 * Claude Desktop starts this on Paul's PC. It talks to the paul-hub Worker with the
 * kitchen code, exactly like the Kitchen app on the phones, so it can only touch the
 * kitchen: recipes, the week and the shopping list. Never the to-do or anything else.
 *
 * The code is read from a local, gitignored secrets file (KITCHEN_SECRETS, a
 * KEY=value file with a KITCHEN_CODE line). It is never logged and never returned.
 *
 * Every new recipe gets a photo: saving one answers with free photos of the dish to choose from
 * (photos.mjs), and add_photo puts the chosen one on it.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { records, send, newId } from './kitchen.mjs';
import { findPhotos, addPhoto } from './photos.mjs';

const AISLES = ['produce', 'bread', 'dairy', 'meat', 'vegetarian', 'pasta', 'tins', 'baking', 'spices', 'frozen', 'drinks', 'household', 'other'];
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_MS = 24 * 3600 * 1000;

/* ---------- Dates: Europe/Amsterdam, ISO weeks with Monday first ---------- */

function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
function isoWeek(date) {
  const d = new Date(date + 'T00:00:00Z');
  const wd = (d.getUTCDay() + 6) % 7;
  const thu = new Date(d.getTime() + (3 - wd) * DAY_MS);
  const year = thu.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const mon1 = jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * DAY_MS;
  const n = 1 + Math.round((d.getTime() - wd * DAY_MS - mon1) / (7 * DAY_MS));
  return { week: `${year}-W${String(n).padStart(2, '0')}`, day: WEEKDAYS[wd], wd };
}
const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
const dateArg = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD. Leave out for today (Amsterdam time).');

/* ---------- Tools ---------- */

const ok = (text) => ({ content: [{ type: 'text', text }] });
const fail = (e) => ({ isError: true, content: [{ type: 'text', text: String(e.message || e) }] });
const safe = (fn) => async (args) => { try { return await fn(args); } catch (e) { return fail(e); } };

// The photos found, as pictures to look at, with what to do next.
async function photoChoice(recipe, words) {
  const again = `Call find_photo with recipeId ${recipe.id} and other words: the dish in English, its local name, or a dish that looks the same (like "beef stew with rice").`;
  let found;
  try { found = await findPhotos(words); } catch (e) { return [{ type: 'text', text: `No photo yet: ${e.message}. Try find_photo again in a minute, with recipeId ${recipe.id}.` }]; }
  if (!found.length) return [{ type: 'text', text: `"${recipe.title}" has no photo yet, and nothing was found for ${words.map((w) => `"${w}"`).join(' or ')}. ${again}` }];
  return [
    { type: 'text', text: `"${recipe.title}" needs a photo. Look at these and call add_photo now with recipeId ${recipe.id} and the photo id of the best one; do not ask Paul to choose. It must show this dish or one that looks the same, finished and appetising: sharp, good light, close by, the food in the middle, no people, text or packaging. If none is good enough: ${again}` },
    ...found.flatMap((p) => [{ type: 'text', text: `${p.id}: ${p.title}` }, { type: 'image', data: p.thumb.toString('base64'), mimeType: 'image/jpeg' }]),
  ];
}
// What to look for: the name, and what its title says between brackets ("Ecuadorian Beef Stew").
const wordsOf = (title) => { const m = /^(.+?)\s*\((.+)\)\s*$/.exec(title); return m ? [m[1], m[2]] : [title]; };

const server = new McpServer({ name: 'kitchen', version: '1.1.0' });

server.registerTool('list_recipes', {
  title: 'List recipes',
  description: "List the recipes in Paul's shared Kitchen app (with his girlfriend, who is vegetarian): id, title, servings, time and whether it is vegetarian.",
  inputSchema: {},
}, safe(async () => {
  const list = (await records()).filter((r) => r.type === 'recipe').sort((a, b) => a.title.localeCompare(b.title));
  if (!list.length) return ok('No recipes yet.');
  return ok(list.map((r) => `${r.id}  ${r.title} (${r.servings} servings${r.time ? ', ' + r.time : ''}${r.veg ? ', vegetarian' : ''})`).join('\n'));
}));

server.registerTool('get_recipe', {
  title: 'Get a recipe',
  description: 'Get one recipe in full, as JSON, by its id (from list_recipes).',
  inputSchema: { id: z.string() },
}, safe(async ({ id }) => {
  const r = (await records()).find((x) => x.type === 'recipe' && x.id === id);
  if (!r) return fail(new Error('No recipe with that id.'));
  const { type, updatedAt, ...rest } = r;
  return ok(JSON.stringify(rest, null, 2));
}));

server.registerTool('save_recipe', {
  title: 'Save a recipe',
  description: [
    "Add a new recipe to Paul's Kitchen app, or replace one (give its id). It shows on both phones within about 10 seconds.",
    'Write it cleaned up: English, metric units (g, ml, tbsp, tsp, pieces), short plain steps, one action each.',
    'Keep what the source gives; do not invent. Where the source gives no amount, pick a sensible one and say so in notes.',
    'Titles are stored with capitals on the main words (Title Case, like "Chickpea and Spinach Curry" or "Seco de Pollo"); the Kitchen formats them itself, so the reply gives the title as stored.',
    'veg must be true only if the whole recipe is vegetarian (no meat or fish; his girlfriend is vegetarian). If meat is optional, keep it out of the ingredients, set veg true and mention the meat option in notes.',
    'aisle is where the item is in a supermarket: ' + AISLES.join(', ') + '.',
    'Where the source splits the ingredients (for the marinade, for the salad), give each ingredient in that part the same group, like "For the marinade", and keep each part together in order.',
    'A new recipe is only done once it has a photo: the reply shows photos to choose from, so look at them and call add_photo right after.',
    'Never use em dashes or en dashes; use commas, colons or "to".',
  ].join(' '),
  inputSchema: {
    id: z.string().regex(/^[a-z0-9]{8,32}$/).optional().describe('Only to replace an existing recipe.'),
    title: z.string().min(1).max(200),
    servings: z.number().int().min(1).max(50),
    time: z.string().max(40).optional().describe('Like "35 min".'),
    veg: z.boolean(),
    ingredients: z.array(z.object({
      qty: z.number().positive().max(100000).nullable().describe('A number, or null for "to taste".'),
      unit: z.string().max(20).optional(),
      item: z.string().min(1).max(120),
      aisle: z.enum(AISLES),
      group: z.string().max(60).optional().describe('The section it is under, like "For the marinade". Leave out when the recipe has no sections.'),
    })).max(80),
    steps: z.array(z.string().min(1).max(1000)).max(40),
    notes: z.string().max(4000).optional(),
  },
}, safe(async (a) => {
  const all = await records();
  const stored = a.id ? all.find((x) => x.type === 'recipe' && x.id === a.id) : null;
  if (a.id && !stored) return fail(new Error('No recipe with that id to replace. Leave id out to add a new one.'));
  const id = a.id || newId();
  const updatedAt = Math.max(Date.now(), stored ? stored.updatedAt + 1 : 0);
  const item = { id, title: a.title, servings: a.servings, time: a.time || '', veg: a.veg,
    ingredients: a.ingredients.map((g) => ({ qty: g.qty, unit: g.unit || '', item: g.item, aisle: g.aisle, ...(g.group ? { group: g.group } : {}) })),
    steps: a.steps, notes: a.notes || '', updatedAt };
  const out = await send([{ op: 'upsert', type: 'recipe', item }]);
  // The Worker stores the title in Title Case; report it as stored.
  const saved = Array.isArray(out.items) ? out.items.find((x) => x.type === 'recipe' && x.id === id) : null;
  const title = (saved && saved.title) || a.title;
  const said = ok(`${stored ? 'Replaced' : 'Saved'} "${title}" (id ${id}).`);
  if (!stored) said.content.push(...await photoChoice({ id, title }, wordsOf(title)));
  return said;
}));

const recipeArg = z.string().regex(/^[a-z0-9]{8,32}$/).describe('The recipe (from list_recipes or save_recipe).');

server.registerTool('find_photo', {
  title: 'Find a photo of a dish',
  description: 'Look for free photos (Wikipedia, Wikimedia Commons, Openverse) of a dish, for a recipe without a good photo or when the first search had none. Shows up to 8 to look at; then call add_photo with the best.',
  inputSchema: { recipeId: recipeArg, words: z.array(z.string().min(2).max(80)).min(1).max(3).optional().describe('What to look for, each on its own: "seco de carne", "Ecuadorian beef stew". Leave out for the title.') },
}, safe(async ({ recipeId, words }) => {
  const r = (await records()).find((x) => x.type === 'recipe' && x.id === recipeId);
  if (!r) return fail(new Error('No recipe with that id.'));
  return { content: await photoChoice(r, words || wordsOf(r.title)) };
}));

server.registerTool('add_photo', {
  title: 'Put a photo on a recipe',
  description: 'Put one of the photos from save_recipe or find_photo on a recipe, with its maker credited. It replaces a photo found earlier; photos Paul took himself stay and go before it.',
  inputSchema: { recipeId: recipeArg, photoId: z.string().regex(/^(c\d{1,12}|o[0-9a-f-]{36})$/).describe('The id in front of the photo, like c12345.') },
}, safe(async ({ recipeId, photoId }) => {
  const { title, credit } = await addPhoto(recipeId, photoId);
  return ok(`"${title}" has its photo now (by ${credit.by}, ${credit.lic}). It shows in the app within about 10 seconds.`);
}));

server.registerTool('delete_recipe', {
  title: 'Delete a recipe',
  description: 'Delete a recipe by id. Only when Paul clearly asks for it.',
  inputSchema: { id: z.string().regex(/^[a-z0-9]{8,32}$/) },
}, safe(async ({ id }) => {
  const all = await records();
  const r = all.find((x) => x.type === 'recipe' && x.id === id);
  if (!r) return fail(new Error('No recipe with that id.'));
  const photos = all.filter((x) => x.type === 'photo' && x.recipeId === id);
  await send([r, ...photos].map((x) => ({ op: 'delete', type: x.type, item: { id: x.id, updatedAt: Math.max(Date.now(), x.updatedAt + 1) } })));
  return ok(`Deleted "${r.title}".`);
}));

/* The plan is Paul's alone (22 Dec 2026): a day record is '<week>:<day>:paul:<breakfast|lunch|dinner>'.
 * Older records of a second person stay on the Worker and are neither shown nor changed here. The old
 * '<week>:<day>' (one shared dinner) is still read, and replaced when that dinner is planned or cleared. */
const WHO = 'paul';
const MEALS = ['breakfast', 'lunch', 'dinner'];
const mealArg = z.enum(MEALS).optional().describe('breakfast, lunch or dinner (the default).');

function mealText(rec, recipes) {
  const what = rec.kind === 'recipe' ? (recipes[rec.recipeId]?.title || 'a deleted recipe') : rec.kind === 'pizza' ? (rec.text || 'Pizza night') : rec.text;
  return what + (rec.servings ? ` (${rec.servings})` : '');
}

server.registerTool('get_week', {
  title: 'Get the week',
  description: "Show Paul's plan for a week (Monday to Sunday): breakfast, lunch and dinner where planned, and that week's extra shopping items.",
  inputSchema: { date: dateArg },
}, safe(async ({ date }) => {
  const d = date || today();
  const { week, wd } = isoWeek(d);
  const monday = addDays(d, -wd);
  const all = await records();
  const recipes = Object.fromEntries(all.filter((x) => x.type === 'recipe').map((r) => [r.id, r]));
  const days = Object.fromEntries(all.filter((x) => x.type === 'day').map((r) => [r.id, r]));
  const lines = WEEKDAYS.map((k, i) => {
    const when = `${k[0].toUpperCase() + k.slice(1)} ${addDays(monday, i)}`;
    const old = days[`${week}:${k}`];
    const meals = MEALS.map((m) => {
      const rec = days[`${week}:${k}:${WHO}:${m}`] || (m === 'dinner' ? old : null);
      return rec ? `${m} ${mealText(rec, recipes)}` : null;
    }).filter(Boolean);
    return `${when}: ${meals.length ? meals.join('; ') : 'nothing planned'}`;
  });
  const extras = all.filter((x) => x.type === 'extra' && x.week === week);
  return ok(`${week}\n${lines.join('\n')}\n\nExtra shopping items: ${extras.length ? extras.map((e) => e.text + (e.qty ? ` (${e.qty})` : '')).join(', ') : 'none'}`);
}));

server.registerTool('plan_day', {
  title: 'Plan a meal',
  description: 'Put a meal on a day: a saved recipe (kind recipe with recipeId), free text (kind text, like "Leftovers" or "Out"), or a pizza night (kind pizza, dinner only). Replaces what was planned for that meal.',
  inputSchema: {
    date: dateArg,
    meal: mealArg,
    kind: z.enum(['recipe', 'text', 'pizza']),
    recipeId: z.string().regex(/^[a-z0-9]{8,32}$/).optional(),
    text: z.string().max(200).optional(),
    servings: z.number().int().min(1).max(50).optional().describe('People, or pizzas for a pizza night.'),
  },
}, safe(async (a) => {
  const d = a.date || today();
  const meal = a.meal || 'dinner';
  const { week, day } = isoWeek(d);
  const all = await records();
  if (a.kind === 'recipe' && !all.some((x) => x.type === 'recipe' && x.id === a.recipeId)) return fail(new Error('recipeId must be a saved recipe (see list_recipes).'));
  if (a.kind === 'text' && !(a.text || '').trim()) return fail(new Error('text is needed for kind text.'));
  if (a.kind === 'pizza' && meal !== 'dinner') return fail(new Error('A pizza night is a dinner.'));
  const stamp = (id) => { const s = all.find((x) => x.type === 'day' && x.id === id); return Math.max(Date.now(), s ? s.updatedAt + 1 : 0); };
  const id = `${week}:${day}:${WHO}:${meal}`;
  const op = { op: 'upsert', type: 'day', item: { id, kind: a.kind, recipeId: a.kind === 'recipe' ? a.recipeId : null,
    text: a.kind === 'recipe' ? '' : (a.text || (a.kind === 'pizza' ? 'Pizza night' : '')),
    servings: a.servings ?? null, updatedAt: stamp(id) } };
  await send([op, ...oldDinnerOps(all, week, day, meal, stamp)]);
  return ok(`Planned ${meal} on ${d}.`);
}));

// An old shared dinner on that day goes when its dinner is planned or cleared.
function oldDinnerOps(all, week, day, meal, stamp) {
  const oldId = `${week}:${day}`;
  const old = meal === 'dinner' && all.some((x) => x.type === 'day' && x.id === oldId);
  return old ? [{ op: 'delete', type: 'day', item: { id: oldId, updatedAt: stamp(oldId) } }] : [];
}

server.registerTool('clear_day', {
  title: 'Clear a meal',
  description: 'Remove a planned meal on a day.',
  inputSchema: { date: dateArg, meal: mealArg },
}, safe(async (a) => {
  const d = a.date || today();
  const meal = a.meal || 'dinner';
  const { week, day } = isoWeek(d);
  const all = await records();
  const stamp = (id) => { const s = all.find((x) => x.type === 'day' && x.id === id); return Math.max(Date.now(), s ? s.updatedAt + 1 : 0); };
  const ops = [`${week}:${day}:${WHO}:${meal}`]
    .filter((id) => all.some((x) => x.type === 'day' && x.id === id))
    .map((id) => ({ op: 'delete', type: 'day', item: { id, updatedAt: stamp(id) } }))
    .concat(oldDinnerOps(all, week, day, meal, stamp));
  if (!ops.length) return ok(`No ${meal} was planned on ${d}.`);
  await send(ops);
  return ok(`Cleared ${meal} on ${d}.`);
}));

server.registerTool('add_shopping_item', {
  title: 'Add to the shopping list',
  description: "Add a free item to a week's shopping list (items from planned recipes are added automatically; do not add those). aisle is one of: " + AISLES.join(', ') + '.',
  inputSchema: {
    text: z.string().min(1).max(200),
    qty: z.string().max(40).optional().describe('Like "2" or "500 g".'),
    aisle: z.enum(AISLES),
    date: dateArg.describe('Any day in the week the list is for. Leave out for this week.'),
  },
}, safe(async (a) => {
  const { week } = isoWeek(a.date || today());
  await send([{ op: 'upsert', type: 'extra', item: { id: newId(), week, text: a.text, qty: a.qty || '', aisle: a.aisle, updatedAt: Date.now() } }]);
  return ok(`Added "${a.text}" to the ${week} list.`);
}));

await server.connect(new StdioServerTransport());
