// The page's pure logic: dough maths, pizza night, weeks, amounts, aisles, recipe titles, times, and the plates.
//   npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

// logic.js is a plain browser script that sets self.KitchenLogic; run it the way the page does.
const holder = {};
new Function('self', readFileSync(new URL('../app/logic.js', import.meta.url), 'utf8'))(holder);
const L = holder.KitchenLogic;
new Function('self', readFileSync(new URL('../app/plates.js', import.meta.url), 'utf8'))(holder);
const P = holder.KitchenPlates;

test('dough: 4 pizzas of 14 inch, regular, matches the old artifact', () => {
  const d = L.doughCalc({ size: 14, count: 4, thickness: 'regular', gf: false, tweaks: {} });
  assert.equal(L.ballGrams(d.ball), '368');
  assert.equal(Math.round(d.flour), 870);
  const g = Object.fromEntries(d.rows.map((r) => [r.key, L.grams(r.grams)]));
  assert.deepEqual(g, { flour: '870', water: '539', yeast: '3.5', salt: '22', sugar: '17', oil: '29' });
  assert.deepEqual(d.rows.map((r) => L.pctText(r.pct)), ['100%', '62%', '0.4%', '2.5%', '2%', '3.3%']);
});

test('dough: thickness, gluten free and tweaks', () => {
  const thin = L.doughCalc({ size: 14, count: 1, thickness: 'thin' });
  assert.equal(Math.round(thin.ball), Math.round(Math.PI * 49 * 2.0345));
  const reg = L.doughCalc({ size: 14, count: 2, thickness: 'regular', gf: false });
  const gf = L.doughCalc({ size: 14, count: 2, thickness: 'regular', gf: true });
  assert.ok(Math.abs(gf.ball - reg.ball * 1.1708) < 1e-9);
  assert.ok(Math.abs(gf.flour - reg.flour * 1.1717) < 1e-9);
  assert.equal(gf.rows[1].key, 'gfWater');
  assert.equal(gf.rows[1].pct, 80);
  assert.equal(gf.rows[0].label, 'Gluten free flour');
  const wet = L.doughCalc({ size: 14, count: 2, thickness: 'regular', tweaks: { water: 65 } });
  assert.equal(wet.rows[1].pct, 65);
  assert.ok(wet.flour < reg.flour); // more water, the same dough weight, so less flour
  assert.equal(L.doughCalc(null).settings.count, 2); // the artifact's settings: 2 of 14 inch, regular
  assert.match(L.bakeNote('thick'), /230 °C and bake 10 to 12 minutes/);
  assert.match(L.bakeNote('regular'), /6 to 8 minutes/);
  assert.match(L.bakeNote('thin'), /5 to 6 minutes/);
});

test('pizza night: mix 3 days before, the day before when gluten free', () => {
  assert.equal(L.mixDate('2026-09-26', false), '2026-09-23');
  assert.equal(L.mixDate('2026-09-26', true), '2026-09-25');
  const p = L.pizzaPlan('2026-09-26', false, '2026-09-23');
  assert.equal(p.title, 'Mix today, Wednesday 23 September');
  assert.equal(p.body, 'Pizza on Saturday 26 September. Anywhere from Tuesday to Thursday works.');
  assert.equal(L.pizzaPlan('2026-09-26', false, '2026-09-20').title, 'Mix on Wednesday 23 September');
  assert.equal(L.pizzaPlan('2026-09-26', false, '2026-09-26').title, 'Pizza tonight');
  assert.equal(L.pizzaPlan('2026-09-26', false, '2026-09-27').state, 'past');
  assert.equal(L.pizzaPlan(null, false, '2026-09-27').state, 'none');
});

test('weeks: ISO numbers and day ids', () => {
  assert.deepEqual(L.isoWeek('2026-09-23'), { week: '2026-W39', day: 'wed', num: 39 });
  assert.equal(L.dateOfDayId('2026-W39:sat'), '2026-09-26');
  assert.equal(L.dayIdOf('2026-09-26'), '2026-W39:sat');
  assert.equal(L.mealId('2026-W39:mon', 'paul', 'dinner'), '2026-W39:mon:paul:dinner');
  assert.equal(L.isOldDayId('2026-W39:mon'), true);
  assert.equal(L.isOldDayId('2026-W39:mon:paul:dinner'), false);
  assert.equal(L.dateOfDayId('2026-W39:sat:paul:dinner'), '2026-09-26');
  assert.equal(L.isoWeek('2027-01-01').week, '2026-W53');
});

test('amounts: parse, print and scale', () => {
  assert.equal(L.parseQty('1,5'), 1.5);
  assert.equal(L.parseQty('1 1/2'), 1.5);
  assert.equal(L.parseQty('½'), 0.5);
  assert.equal(L.parseQty('1½'), 1.5);
  assert.equal(L.parseQty(''), null);
  assert.ok(Number.isNaN(L.parseQty('a bit')));
  assert.ok(Number.isNaN(L.parseQty('0')));
  assert.equal(L.amountText(2, 'tins'), '2 tins');
  assert.equal(L.amountText(1.5, 'tsp'), '1½ tsp');
  assert.equal(L.amountText(0.25, 'tsp'), '¼ tsp');
  assert.equal(L.amountText(1500, 'g'), '1.5 kg');
  assert.equal(L.amountText(3.48, 'g'), '3.5 g');
  assert.equal(L.amountText(null, 'pinch'), 'pinch');
  assert.equal(L.amountText(3, ''), '3');
  assert.equal(L.amountText(L.scale(200, 2 / 4), 'g'), '100 g');
});

test('cups and pieces read one or many by the amount', () => {
  assert.equal(L.amountText(0.5, 'cups'), '½ cup');
  assert.equal(L.amountText(1, 'cups'), '1 cup');
  assert.equal(L.amountText(1.5, 'cup'), '1½ cups');
  assert.equal(L.amountText(L.scale(1, 3 / 4), 'cup'), '¾ cup');
  assert.equal(L.amountText(1, 'pieces'), '1 piece');
  assert.equal(L.amountText(4, 'pcs'), '4 pieces');
  assert.equal(L.amountText(1 / 3, 'Cups'), '⅓ cup');
});

test('ingredient sections keep their order and run together', () => {
  const g = (item, group) => ({ qty: 1, unit: '', item, aisle: 'other', group });
  const out = L.ingredientGroups([g('salt'), g('lemon', 'For the marinade'), g('garlic', 'For the marinade'), g('potatoes', 'For the roast potatoes'), g('oil', ' For the marinade ')]);
  assert.deepEqual(out.map((s) => [s.group, s.items.map((i) => i.item)]), [
    ['', ['salt']], ['For the marinade', ['lemon', 'garlic']], ['For the roast potatoes', ['potatoes']], ['For the marinade', ['oil']],
  ]);
  assert.deepEqual(L.ingredientGroups([]), []);
  assert.deepEqual(L.ingredientGroups(undefined), []);
});

test('aisles: a sensible guess in the right order', () => {
  const cases = {
    'coconut milk': 'tins', milk: 'dairy', 'black pepper': 'spices', 'red pepper': 'produce', chickpeas: 'tins', eggs: 'dairy',
    aubergine: 'produce', eggplant: 'produce', 'bread flour': 'baking', 'basmati rice': 'pasta', 'olive oil': 'spices', tofu: 'vegetarian',
    'frozen peas': 'frozen', 'toilet paper': 'household', 'chicken thighs': 'meat', 'ricotta salata': 'dairy', 'onion, chopped': 'produce',
    'garlic cloves': 'produce', mystery: 'other', spinach: 'produce', 'crème fraîche': 'dairy',
  };
  for (const [item, aisle] of Object.entries(cases)) assert.equal(L.guessAisle(item), aisle, item);
});

test('titles: capitals on the words that need them', () => {
  const cases = [
    ['chickpea and spinach curry', 'Chickpea and Spinach Curry'],
    ['Bulgogi Chicken', 'Bulgogi Chicken'],
    ['seco de pollo', 'Seco de Pollo'],
    ['pasta alla norma', 'Pasta alla Norma'],
    ["bucatini all'amatriciana", "Bucatini all'Amatriciana"],
    ['lemon chicken traybake', 'Lemon Chicken Traybake'],
    ['oyakodon', 'Oyakodon'],
    ['BBQ pulled pork', 'BBQ Pulled Pork'],
    ['CHICKEN CURRY WITH RICE', 'Chicken Curry with Rice'],
    ['BLT', 'BLT'],
    ['stir-fry with ready-to-eat noodles', 'Stir-Fry with Ready-to-Eat Noodles'],
    ["shepherd's pie", "Shepherd's Pie"],
    ['a simple salad', 'A Simple Salad'],
    ['pasta e fagioli', 'Pasta e Fagioli'],
    ['coq au vin', 'Coq au Vin'],
    ["canard à l'orange", "Canard à l'Orange"],
    ['5-minute overnight oats', '5-Minute Overnight Oats'],
    ['Chickpea And Spinach Curry', 'Chickpea and Spinach Curry'],
    ['salmon: a quick one', 'Salmon: A Quick One'],
    ['curry (with rice)', 'Curry (with Rice)'],
    ['NY-style pizza', 'NY-Style Pizza'],
    ['what to cook with', 'What to Cook With'],
    ['  lots   of  space ', 'Lots of Space'],
    ['', ''],
    ['crème brûlée', 'Crème Brûlée'],
    ['pollo a la brasa', 'Pollo a la Brasa'],
    ['Seco De Pollo', 'Seco de Pollo'],
    ["l'orange tart", "L'Orange Tart"],
    ['MAC n CHEESE', 'Mac n Cheese'],
    ['CHILLI (v)', 'Chilli (V)'],
    ['chana dal curry', 'Chana Dal Curry'],
    ['bbq chicken wings', 'BBQ Chicken Wings'],
    ['BBQ PULLED PORK', 'BBQ Pulled Pork'],
    ['4th of july burgers', '4th of July Burgers'],
    ['70s prawn cocktail', '70s Prawn Cocktail'],
    ["nell's chicken pie", "Nell's Chicken Pie"],
    ["mac 'n' cheese", "Mac 'n' Cheese"],
    ['TOM YUM', 'Tom Yum'],
    ['İSKENDER KEBAP İLE PİLAV', 'Iskender Kebap Ile Pilav'],
    ['ijsbergsla met kip', 'IJsbergsla met Kip'],
    ["hachee van 't oosten", "Hachee van 't Oosten"],
    ['grilled t-bone steak', 'Grilled T-Bone Steak'],
    ['stir\u2011fry', 'Stir\u2011Fry'], // a non-breaking hyphen
    ['ხაჭაპური', 'ხაჭაპური'],
  ];
  for (const [typed, want] of cases) {
    assert.equal(L.titleCase(typed), want, typed);
    assert.equal(L.titleCase(want), want, 'twice: ' + want); // running it again changes nothing
    assert.equal(L.titleCase(L.titleCase(typed)), L.titleCase(typed), 'twice: ' + typed);
  }
});

// The Worker keeps its own copy of titleCase. If the two ever differ, the page's fixTitles and the
// Worker keep rewriting each other's titles, so check them against each other when the todo repo
// sits next to this one.
const WORKER = new URL('../../todo/worker/src/kitchen.js', import.meta.url);
test('titles: the Worker gives the same titles', { skip: !existsSync(WORKER) && 'no todo repo next to this one' }, async () => {
  const W = await import(WORKER.href);
  const bits = ['a', 'n', 's', 't', 'A', 'N', 'T', 'X', 'İ', 'ß', 'é', 'ij', "'", '’', '-', '/', '‑', ':', '(', ' ', '  ',
    '4', 'th', 'and', 'AND', 'de', 'dal', 'bbq', "all'", 'nell', "l'", 'Mc', 'van', 'ǅ', 'ხ', 'ς', '\t', '&', 'PASTA', 'with'];
  let seed = 7;
  const pick = () => bits[(seed = (seed * 1103515245 + 12345) % 2147483648) % bits.length];
  for (let i = 0; i < 20000; i++) {
    let s = '';
    for (let j = 1 + (i % 7); j > 0; j--) s += pick();
    assert.equal(W.titleCase(s), L.titleCase(s), JSON.stringify(s));
  }
});

test('stepParts: amounts where an ingredient is used, timers, once per step, scaled', () => {
  const ingredients = [
    { qty: 400, unit: 'g', item: 'beef sirloin', aisle: 'meat' }, { qty: 1, unit: '', item: 'red onion' },
    { qty: 2, unit: '', item: 'tomatoes' }, { qty: null, unit: '', item: 'salt' }, { qty: 3, unit: 'cloves', item: 'garlic' },
  ];
  const at = (step, factor) => L.stepParts({ ingredients, steps: [step] }, 0, factor);
  assert.deepEqual(at('Sear the beef for 2 min, then the onion and tomato with the beef. Salt.'), [
    { text: 'Sear the ' }, { amt: '400 g beef' }, { text: ' for ' }, { timer: '2 min', secs: 120 },
    { text: ', then the ' }, { amt: '1 onion' }, { text: ' and ' }, { amt: '2 tomato' }, { text: ' with the beef. Salt.' },
  ]);
  assert.deepEqual(at('Crush the garlic. Simmer 1-2 hours.', 0.5), [{ text: 'Crush the ' }, { amt: '1½ cloves garlic' }, { text: '. Simmer ' }, { timer: '1-2 hours', secs: 3600 }, { text: '.' }]);
  assert.deepEqual(at('Rest it.'), [{ text: 'Rest it.' }]);
});

test('stepParts: never a wrong amount', () => {
  const amts = (ingredients, steps, factor) => steps.map((_, i) => L.stepParts({ ingredients, steps }, i, factor).filter((p) => p.amt).map((p) => p.amt));
  // The water for the rice is not the rice.
  const rice = [{ qty: 100, unit: 'g', item: 'rice, raw' }, { qty: 250, unit: 'g', item: 'water, for the rice' }];
  assert.deepEqual(amts(rice, ['Rinse the rice.', 'Cook the rice.']), [['100 g rice'], []]);
  // Two ingredients share the word: say nothing.
  const oil = [{ qty: 10, unit: 'g', item: 'olive oil' }, { qty: 5, unit: 'g', item: 'sesame oil' }];
  assert.deepEqual(amts(oil, ['Heat the oil.', 'Add the sesame oil.']), [[], ['5 g sesame oil']]);
  // An amount written in the step wins, and follows the servings.
  const butter = [{ qty: 60, unit: 'g', item: 'butter' }];
  assert.deepEqual(amts(butter, ['Melt 30 g of the butter.', 'Add the rest of the butter.'], 2), [['60 g'], []]);
  assert.deepEqual(amts(butter, ['Melt half the butter.']), [[]]);
  assert.deepEqual(amts(butter, ['Melt a little butter.']), [[]]);
  assert.deepEqual(amts([{ qty: 100, unit: 'ml', item: 'light lager' }], ['Warm 100 ml beer.', 'Use 80 ml batter.'], 2), [['200 ml'], []]);
  // The steak garlic is garlic, not steak.
  const steak = [{ qty: 150, unit: 'g', item: 'beef steak', aisle: 'meat' }, { qty: 5, unit: 'g', item: 'garlic, minced' }];
  assert.deepEqual(amts(steak, ['Mix the steak garlic with oil.', 'Coat the steak.']), [['5 g garlic'], []]);
});

// What the Worker takes. A refused save used to vanish, so the page asks first with the same rules.
const okRecipe = () => ({ title: 'Saffron Rice', servings: 2, time: '20 min', veg: true, notes: 'From the stall.',
  ingredients: [{ qty: 0.5, unit: 'g', item: 'saffron', aisle: 'spices', group: 'For the rice' }, { qty: null, unit: '', item: 'salt', aisle: 'spices' }], steps: ['Bloom the saffron.'] });

test('amounts: only none, or above 0 up to 100000, as the Worker has it', () => {
  for (const q of [null, 0.001, 0.5, 1, 100000]) assert.equal(L.qtyOk(q), true, String(q));
  for (const q of [0, -1, 100000.1, NaN, Infinity, '2', undefined, true]) assert.equal(L.qtyOk(q), false, String(q));
  // The audit's case: 0.0004 is sent rounded to three places, which is 0.
  assert.equal(L.qtyOk(Math.round(L.parseQty('0.0004') * 1000) / 1000), false);
  assert.equal(L.qtyOk(Math.round(L.parseQty('0/5') * 1000) / 1000), false);
  assert.equal(L.qtyOk(Math.round(L.parseQty('0.0005') * 1000) / 1000), true);
});

test('recipes: a recipe the Worker takes has no problem, one it refuses says why', () => {
  assert.equal(L.recipeProblem(okRecipe()), '');
  const why = (change) => { const r = okRecipe(); change(r); return L.recipeProblem(r); };
  assert.equal(why((r) => { r.ingredients[1].qty = 0; }), 'The amount on row 2 must be from 0.001 to 100000.');
  assert.equal(why((r) => { r.ingredients[0].qty = 100001; }), 'The amount on row 1 must be from 0.001 to 100000.');
  assert.equal(why((r) => { delete r.ingredients[0].qty; }), '');
  assert.match(why((r) => { r.title = '  '; }), /title/);
  assert.match(why((r) => { r.title = 'a'.repeat(201); }), /title/);
  assert.equal(why((r) => { r.title = 'a'.repeat(200); }), '');
  assert.match(why((r) => { r.servings = 0; }), /Servings/);
  assert.match(why((r) => { r.servings = 2.5; }), /Servings/);
  assert.match(why((r) => { r.time = 'a'.repeat(41); }), /time/);
  assert.equal(why((r) => { r.time = null; }), '');
  assert.match(why((r) => { r.veg = 'yes'; }), /Vegetarian/);
  assert.match(why((r) => { r.ingredients = Array(81).fill(r.ingredients[0]); }), /80 ingredients/);
  assert.match(why((r) => { r.ingredients[0].item = ''; }), /Row 1 needs an item/);
  assert.match(why((r) => { r.ingredients[1].aisle = 'fridge'; }), /Row 2 needs an aisle/);
  assert.match(why((r) => { r.ingredients[0].unit = 'a'.repeat(21); }), /unit on row 1/);
  assert.match(why((r) => { r.ingredients[0].group = 'a'.repeat(61); }), /section name on row 1/);
  assert.match(why((r) => { r.steps = Array(41).fill('Stir.'); }), /40 steps/);
  assert.match(why((r) => { r.steps = ['Stir.', '']; }), /Step 2/);
  assert.match(why((r) => { r.steps = ['a'.repeat(1001)]; }), /Step 1/);
  assert.match(why((r) => { r.notes = 'a'.repeat(4001); }), /notes/);
  assert.equal(why((r) => { r.notes = 'a'.repeat(3990) + ' '.repeat(30); }), ''); // spaces at the end are cleaned off first
  // Every field within its own limit, the whole of it past 60000 characters.
  assert.match(why((r) => { r.ingredients = Array.from({ length: 80 }, () => ({ qty: 1, unit: 'a'.repeat(20), item: 'a'.repeat(120), aisle: 'other', group: 'a'.repeat(60) })); r.steps = Array(40).fill('a'.repeat(1000)); r.notes = 'a'.repeat(4000); }), /too long to save/);
  for (const bad of [null, [], 'x', 5]) assert.notEqual(L.recipeProblem(bad), '');
});

// The Worker keeps the rules themselves (cleanRecipe). If the two ever differ, the form either stops
// a recipe the Worker would take or sends one it refuses, so check them against each other when the
// todo repo sits next to this one.
test('recipes: the Worker refuses the same recipes', { skip: !existsSync(WORKER) && 'no todo repo next to this one' }, async () => {
  const W = await import(WORKER.href);
  assert.deepEqual(L.AISLE_KEYS, W.AISLES);
  const a = (n, c = 'a') => c.repeat(n);
  const values = {
    title: ['', '   ', a(200), a(201), ' ' + a(200) + ' ', a(200, 'A'), 5, null, undefined, 'a\u0000b', '\u0001'],
    servings: [0, 1, 50, 51, 1.5, '2', null, undefined, NaN],
    time: [undefined, null, '', a(40), a(41), a(41, ' '), 5],
    veg: [true, false, 'yes', 1, null, undefined],
    ingredients: [null, undefined, 'x', {}, [], Array(80).fill(okRecipe().ingredients[0]), Array(81).fill(okRecipe().ingredients[0]), [null], [[]], ['x'], [5]],
    steps: [null, undefined, 'x', {}, [], Array(40).fill('Stir.'), Array(41).fill('Stir.'), [''], ['  '], [a(1000)], [a(1001)], [5], [null]],
    notes: [undefined, null, '', a(4000), a(4001), a(3990) + a(30, ' '), a(3990) + a(30, '\n') + 'x', 'a\r\nb\rc\n\n\n\nd', 5, {}],
  };
  const inIng = {
    qty: [undefined, null, 0, -1, 0.0004, 0.0005, 0.001, 1e-9, 100000, 100000.1, NaN, Infinity, '2', true],
    unit: [undefined, null, '', a(20), a(21), ' ' + a(20) + ' ', 5],
    item: [undefined, null, '', '  ', a(120), a(121), 5, '\u0000'],
    aisle: [...W.AISLES, 'fridge', '', undefined, null, 5],
    group: [undefined, null, '', '  ', a(60), a(61), 5],
  };
  const cases = [null, [], 'x', okRecipe()];
  const set = (o, k, v) => { if (v === undefined) delete o[k]; else o[k] = v; };
  for (const [k, list] of Object.entries(values)) for (const v of list) { const r = okRecipe(); set(r, k, v); cases.push(r); }
  for (const [k, list] of Object.entries(inIng)) for (const v of list) { const r = okRecipe(); set(r.ingredients[0], k, v); cases.push(r); }
  // The size limit, to the character: notes padded until the cleaned recipe is just under, at, and over it.
  const big = okRecipe();
  big.ingredients = Array.from({ length: 80 }, (_, i) => ({ qty: i + 1, unit: a(20), item: a(120), aisle: 'other', group: a(60) }));
  big.steps = Array(39).fill(a(1000));
  big.notes = '';
  const room = W.LIMITS.recipeBytes - JSON.stringify(W.cleanRecipe(big).value).length;
  assert.ok(room > 2 && room < 4000, 'room ' + room);
  for (const d of [-1, 0, 1, 2]) cases.push({ ...big, notes: a(room + d) });
  cases.push({ ...big, notes: a(room - 1), title: 'a "quoted" \ title' }, { ...big, notes: a(room - 2), title: 'a "quoted" \ title' });
  let refused = 0;
  for (const r of cases) {
    const w = W.cleanRecipe(r).error || '';
    if (w) refused++;
    assert.equal(!!L.recipeProblem(r), !!w, JSON.stringify(r).slice(0, 160) + ' -> Worker: ' + (w || 'takes it') + ', page: ' + (L.recipeProblem(r) || 'takes it'));
  }
  assert.ok(refused > 30 && cases.length - refused > 30, `${refused} of ${cases.length}`);
});

test('time: waiting counts, and what starts the day before says so', () => {
  const need = (time, ...steps) => L.needs({ time, steps });
  assert.equal(need(''), null);
  assert.deepEqual(need('35 min', 'Fry the onion 5 minutes.'), { min: 35, ahead: false });
  assert.deepEqual(need('1 h 10 min'), { min: 70, ahead: false });
  assert.deepEqual(need('20 min', 'Freeze the beef 30 minutes, then slice it.'), { min: 50, ahead: false });
  assert.deepEqual(need('40 min', 'Rest 10 minutes.'), { min: 40, ahead: false }); // within the time written
  assert.deepEqual(need('30 min plus 1 h rest'), { min: 90, ahead: false });
  assert.deepEqual(need('30 min plus overnight'), { min: 30, ahead: true });
  assert.deepEqual(need('30 min', 'Marinate the pork overnight.'), { min: 30, ahead: true });
  assert.deepEqual(need('25 min', 'Refrigerate for up to 3 days.'), { min: 25, ahead: false });
});

test('search: every word, accents and small typos, titles first', () => {
  const r = (title, items, veg = false) => ({ title, veg, ingredients: items.map((item) => ({ item })) });
  const all = [r('Rice Pudding', ['rice', 'milk'], true), r('Seco de Pollo', ['chicken thighs', 'cooked rice']), r('Flammkuchen', ['crème fraîche', 'onion']), r('Oyakodon', ['chicken', 'eggs', 'rice'])];
  const find = (q) => { const f = L.findRecipes(q, all); return [f.list.map((x) => x.title), f.close]; };
  assert.deepEqual(find('rice'), [['Rice Pudding', 'Seco de Pollo', 'Oyakodon'], false]);
  assert.deepEqual(find('chicken egg'), [['Oyakodon'], false]);
  assert.deepEqual(find('creme fraiche'), [['Flammkuchen'], false]);
  assert.deepEqual(find('vegetarian'), [['Rice Pudding'], false]);
  assert.deepEqual(find('oyakadon'), [['Oyakodon'], true]);
  assert.deepEqual(find('chikcen'), [['Seco de Pollo', 'Oyakodon'], true]); // two letters swapped
  assert.deepEqual(find('flamkuchen'), [['Flammkuchen'], true]);
  assert.deepEqual(find('zzz'), [[], false]);
  assert.deepEqual(find('lobster'), [[], true]);
});

test('short names drop what is between brackets', () => {
  assert.equal(L.shortTitle('Pollo Sudado (Ecuadorian Braised Chicken)'), 'Pollo Sudado');
  assert.equal(L.shortTitle('(Untitled)'), '(Untitled)');
});

test('what is between brackets is the line under the name', () => {
  assert.equal(L.subTitle('Pollo Sudado (Ecuadorian Braised Chicken)'), 'Ecuadorian Braised Chicken');
  assert.equal(L.subTitle('Oyakodon'), '');
  assert.equal(L.subTitle('(Untitled)'), '');
});

test('cravings come from the title and the ingredients', () => {
  const of = (title, ...items) => L.cravingsOf({ title, ingredients: items.map((item) => ({ item })) });
  assert.deepEqual(of('Bulgogi Chicken', 'chicken', 'rice'), ['Korean', 'Chicken', 'Rice bowl']);
  assert.deepEqual(of('Seco de Carne (Ecuadorian Beef Stew)', 'riblappen'), ['Ecuadorian', 'Beef']);
  assert.deepEqual(of('Gyudon', 'bavette, sliced', 'cooked rice'), ['Beef', 'Rice bowl']);
  assert.deepEqual(of('Dakjuk (Korean Chicken Porridge)', 'cooked rice', 'chicken thigh'), ['Korean', 'Chicken', 'Soup']);
  assert.deepEqual(of('Tomato Soup', 'chicken stock', 'tomatoes'), ['Soup']); // stock is not chicken
  assert.deepEqual(of('Chicharrón', 'pork belly'), []);
  assert.deepEqual(of('Pancakes', 'flour', 'egg'), ['Breakfast']);
});

test('pickles, sauces and dough are not a meal', () => {
  const meal = (title) => L.isMeal({ title });
  assert.deepEqual(['Oyakodon', 'Refrigerator Dill Pickles', 'Lamb Leg Marinade', 'Flammkuchen Dough', 'Chimichurri', 'Buffalo Wings'].filter(meal), ['Oyakodon', 'Buffalo Wings']);
});

const bowl = { id: 'testbowl', updatedAt: 1, ingredients: [
  { qty: 200, unit: 'g', item: 'beef, sliced', aisle: 'meat' }, { qty: 1, unit: '', item: 'onion', aisle: 'produce' },
  { qty: 250, unit: 'g', item: 'cooked rice', aisle: 'pasta' }, { qty: 100, unit: 'ml', item: 'water', aisle: 'other' }, { qty: null, unit: '', item: 'salt', aisle: 'spices' },
], steps: ['Soften the onion.', 'Add the beef and the water.', 'Season.'] };

test('plates: a piece per ingredient, the same every time, water and salt left out', () => {
  const p = P.reveal(bowl);
  assert.deepEqual(p.map((x) => x.i).sort(), [0, 1, 2]);
  for (const x of p) assert.match(x.d, /^M[\d. L-]+Z$/);
  assert.deepEqual(P.reveal({ ...bowl, updatedAt: 2 }).map((x) => x.d), p.map((x) => x.d));
});

test('plates: drawn without a photo, on a card too', () => {
  assert.doesNotMatch(P.plateHtml(bowl), /<img/);
  assert.equal((P.plateHtml(bowl).match(/<path/g) || []).length, 3);
  assert.match(P.wideHtml(bowl), /class="plate"/);
  assert.match(P.wideHtml({ ...bowl, id: Object.keys(P.PHOTOS)[0] }), /photos\/wide\/\w+\.webp/);
});

test('plates: every photo has a file and a credit, and every file a photo', () => {
  const files = (dir) => readdirSync(new URL('../app/photos/' + dir, import.meta.url)).filter((f) => f.endsWith('.webp')).map((f) => f.replace('.webp', '')).sort();
  const ids = Object.keys(P.PHOTOS).sort();
  assert.deepEqual(ids, files(''));
  assert.deepEqual(ids.filter((id) => id !== 'pizza'), files('wide/'));
  for (const [id, x] of Object.entries(P.PHOTOS)) assert.ok(x.by && x.lic && /^https:\/\//.test(x.page), id);
});
