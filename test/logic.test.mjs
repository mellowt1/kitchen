// The page's pure logic: dough maths, pizza night, weeks, amounts, aisles, recipe titles, the shopping list.
//   npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

// logic.js is a plain browser script that sets self.KitchenLogic; run it the way the page does.
const holder = {};
new Function('self', readFileSync(new URL('../app/logic.js', import.meta.url), 'utf8'))(holder);
const L = holder.KitchenLogic;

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
  assert.equal(L.mixDueToday(['2026-09-26', '2026-10-03'], false, '2026-09-23'), '2026-09-26');
  assert.equal(L.mixDueToday(['2026-09-26'], true, '2026-09-23'), null);
});

test('weeks: ISO numbers, ranges and day ids', () => {
  assert.deepEqual(L.isoWeek('2026-09-23'), { week: '2026-W39', day: 'wed', num: 39 });
  assert.equal(L.weekRange('2026-W39'), '21 to 27 Sep');
  assert.equal(L.weekRange('2026-W40'), '28 Sep to 4 Oct');
  assert.equal(L.dateOfDayId('2026-W39:sat'), '2026-09-26');
  assert.equal(L.dayIdOf('2026-09-26'), '2026-W39:sat');
  assert.equal(L.weekDays('2026-W39')[0].date, '2026-09-21');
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

test('cups and pieces read one or many by the amount, and add up', () => {
  assert.equal(L.amountText(0.5, 'cups'), '½ cup');
  assert.equal(L.amountText(1, 'cups'), '1 cup');
  assert.equal(L.amountText(1.5, 'cup'), '1½ cups');
  assert.equal(L.amountText(L.scale(1, 3 / 4), 'cup'), '¾ cup');
  assert.equal(L.amountText(1, 'pieces'), '1 piece');
  assert.equal(L.amountText(4, 'pcs'), '4 pieces');
  assert.equal(L.amountText(1 / 3, 'Cups'), '⅓ cup');
  assert.equal(L.sumText([{ qty: 1, unit: 'cup' }, { qty: 0.5, unit: 'cups' }]), '1½ cups');
  assert.equal(L.sumText([{ qty: 2, unit: 'pieces' }, { qty: 1, unit: 'piece' }, { qty: 100, unit: 'g' }]), '3 pieces + 100 g');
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

test('shopping: recipes scaled by servings, combined per item, extras, ticks, aisle order', () => {
  const byKey = {
    'recipe:curry': { id: 'curry', servings: 4, ingredients: [
      { qty: 2, unit: 'tins', item: 'chickpeas, drained', aisle: 'tins' },
      { qty: 200, unit: 'g', item: 'spinach', aisle: 'produce' },
      { qty: 1, unit: '', item: 'onion, chopped', aisle: 'produce' },
      { qty: null, unit: '', item: 'salt', aisle: 'spices' },
    ] },
    'recipe:norma': { id: 'norma', servings: 2, ingredients: [
      { qty: 1, unit: '', item: 'Onion', aisle: 'produce' },
      { qty: 0.8, unit: 'kg', item: 'spinach', aisle: 'produce' },
    ] },
    // meals kept from the old second plan are not read
    'day:2026-W39:mon:paul:dinner': { kind: 'recipe', recipeId: 'norma', servings: 2 },
    'day:2026-W39:mon:olivia:dinner': { kind: 'recipe', recipeId: 'norma', servings: 8 },
    'day:2026-W39:thu:olivia:dinner': { kind: 'recipe', recipeId: 'curry', servings: 4 },
    'day:2026-W39:tue:paul:lunch': { kind: 'recipe', recipeId: 'curry', servings: 2 },
    'day:2026-W39:wed:paul:dinner': { kind: 'text', text: 'Leftovers' },
    'day:2026-W40:mon:paul:dinner': { kind: 'recipe', recipeId: 'curry', servings: 4 },
    'extra:x1': { id: 'x1', week: '2026-W39', text: 'Bread flour', qty: '870 g', aisle: 'baking' },
    'extra:x2': { id: 'x2', week: '2026-W40', text: 'Milk', qty: '', aisle: 'dairy' },
    'tick:2026-W39|i:onion': { on: true },
  };
  const s = L.shoppingList('2026-W39', byKey);
  // to buy: fresh things and the flour added by hand; to check at home: the chickpeas; salt is a staple
  assert.deepEqual(s.buy.map((g) => g.aisle), ['produce', 'baking']);
  assert.deepEqual(s.check.map((g) => g.aisle), ['tins']);
  assert.deepEqual(s.groups.map((g) => g.aisle), ['produce', 'baking', 'tins']);
  assert.deepEqual(s.groups[0].lines.map((l) => [l.name, l.qty, l.on]), [['Onion', '1½', true], ['Spinach', '900 g', false]]);
  assert.equal(s.groups[1].lines[0].extraId, 'x1');
  assert.equal(s.groups[1].lines[0].qty, '870 g');
  assert.equal(s.groups[2].lines[0].name, 'Chickpeas');
  assert.equal(s.groups[2].lines[0].qty, '1 tins');
  assert.deepEqual(s.staples, [{ key: 'i:salt', name: 'Salt' }]);
  assert.equal(s.total, 4);
  assert.equal(s.left, 3);
  assert.equal(s.toBuy, 2);
  assert.equal(L.shoppingList('2026-W41', byKey).total, 0);
  assert.equal(L.sumText([{ qty: 1, unit: 'tin' }, { qty: 2, unit: 'tins' }, { qty: 100, unit: 'g' }]), '3 tin + 100 g');
  // more servings scale it; a different meal or a different day is its own pot
  const more = Object.assign({}, byKey, { 'day:2026-W39:mon:paul:dinner': { kind: 'recipe', recipeId: 'norma', servings: 4 } });
  assert.equal(L.shoppingList('2026-W39', more).groups[0].lines.find((l) => l.name === 'Spinach').qty, '1.7 kg');
  const lunch = Object.assign({}, byKey, { 'day:2026-W39:mon:paul:lunch': { kind: 'recipe', recipeId: 'norma', servings: 2 } });
  assert.equal(L.shoppingList('2026-W39', lunch).groups[0].lines.find((l) => l.name === 'Spinach').qty, '1.7 kg');
  // an old shared day is not read any more (the page splits it first)
  assert.equal(L.shoppingList('2026-W39', { 'recipe:norma': byKey['recipe:norma'], 'day:2026-W39:mon': { kind: 'recipe', recipeId: 'norma' } }).total, 0);
  assert.equal(L.mealId('2026-W39:mon', 'paul', 'lunch'), '2026-W39:mon:paul:lunch');
  assert.equal(L.isOldDayId('2026-W39:mon'), true);
  assert.equal(L.isOldDayId('2026-W39:mon:paul:dinner'), false);
  assert.equal(L.dateOfDayId('2026-W39:sat:paul:dinner'), '2026-09-26');
});

test('shopping: buy or check, staples, no water, toppings per night, what it is for', () => {
  const byKey = {
    'recipe:seco': { id: 'seco', title: 'Seco de Carne (Ecuadorian Beef Stew)', servings: 2, ingredients: [
      { qty: 800, unit: 'g', item: 'riblappen', aisle: 'meat' },
      { qty: 2, unit: 'pieces', item: 'tomato', aisle: 'produce' },
      { qty: 420, unit: 'ml', item: 'hot water', aisle: 'other' },
      { qty: 1, unit: 'l', item: 'Water', aisle: 'other' },
      { qty: 160, unit: 'g', item: 'leftover cooked white rice', aisle: 'pasta' },
      { qty: 1, unit: 'tsp', item: 'ground cumin', aisle: 'spices' },
      { qty: null, unit: '', item: 'black pepper', aisle: 'spices' },
      { qty: 2, unit: 'cloves', item: 'garlic', aisle: 'produce' },
    ] },
    'recipe:flamm': { id: 'flamm', title: 'Flammkuchen Dough', servings: 2, ingredients: [
      { qty: 200, unit: 'g', item: 'all purpose flour', aisle: 'baking' },
    ] },
    'day:2026-W42:mon:paul:dinner': { kind: 'recipe', recipeId: 'seco', servings: 2 },
    'day:2026-W42:tue:paul:dinner': { kind: 'recipe', recipeId: 'flamm', servings: 2 },
    'day:2026-W42:sat:paul:dinner': { kind: 'pizza', servings: 3 },
    'day:2026-W42:fri:olivia:dinner': { kind: 'pizza', servings: 3 }, // the old second plan: not read
    'day:2026-W42:sun:paul:dinner': { kind: 'pizza', servings: 3 },
    'day:2026-W42:wed:paul:dinner': { kind: 'text', text: 'Leftovers' },
    'dough:dough': { night: '2026-10-18', toppings: {
      pizza: [{ qty: 125, unit: 'g', item: 'Mozzarella', aisle: 'dairy' }, { qty: null, unit: '', item: 'Basil', aisle: 'produce' }],
      flammkuchen: [{ qty: 200, unit: 'g', item: 'Crème fraîche', aisle: 'dairy' }, { qty: 150, unit: 'g', item: 'Bacon lardons', aisle: 'meat' }],
    } },
    'staple:i:garlic': { on: true },
    'staple:i:black pepper': { on: false }, // put back on the list
    'tick:2026-W42|i:mozzarella': { on: true },
  };
  const s = L.shoppingList('2026-W42', byKey);
  const names = (gs) => gs.flatMap((g) => g.lines.map((l) => l.name));
  assert.deepEqual(names(s.buy), ['Basil', 'Tomato', 'Crème fraîche', 'Mozzarella', 'Bacon lardons', 'Riblappen']);
  assert.deepEqual(names(s.check), ['All purpose flour', 'Black pepper', 'Ground cumin']);
  assert.deepEqual(s.staples.map((x) => x.name), ['Garlic']);
  // two pizza nights (Sat, Sun; the dough's night is that Sunday): toppings twice
  const line = (n) => s.groups.flatMap((g) => g.lines).find((l) => l.name === n);
  assert.equal(line('Mozzarella').qty, '250 g');
  assert.equal(line('Mozzarella').on, true);
  assert.deepEqual(line('Mozzarella').dishes, ['Pizza night']);
  assert.equal(line('Crème fraîche').qty, '200 g');
  assert.deepEqual(line('Riblappen').dishes, ['Seco de Carne']);
  assert.deepEqual(s.dishes, ['Seco de Carne', 'Flammkuchen Dough', 'Pizza night']);
  assert.equal(s.dinners, 5);
  assert.equal(s.toBuy, 5);
  assert.deepEqual(L.toppingNights('2026-W42', byKey), { pizza: 2, flammkuchen: 1 });
  // a written flammkuchen night counts and names itself
  const written = Object.assign({}, byKey, { 'day:2026-W42:tue:paul:dinner': { kind: 'text', text: 'flammkuchen with Olivia' } });
  assert.ok(L.shoppingList('2026-W42', written).dishes.includes('Flammkuchen'));
  // without pizza nights the toppings stay off
  assert.equal(L.shoppingList('2026-W41', byKey).total, 0);
  assert.equal(L.shortTitle('Pollo Sudado (Ecuadorian Braised Chicken)'), 'Pollo Sudado');
});

test('typed lines: amount, unit and item', () => {
  assert.deepEqual(L.parseItemLine('250 g mozzarella'), { qty: 250, unit: 'g', item: 'mozzarella' });
  assert.deepEqual(L.parseItemLine('250g mozzarella'), { qty: 250, unit: 'g', item: 'mozzarella' });
  assert.deepEqual(L.parseItemLine('2 balls burrata'), { qty: 2, unit: 'balls', item: 'burrata' });
  assert.deepEqual(L.parseItemLine('1/2 tin tomatoes'), { qty: 0.5, unit: 'tin', item: 'tomatoes' });
  assert.deepEqual(L.parseItemLine('2 red onions'), { qty: 2, unit: '', item: 'red onions' });
  assert.deepEqual(L.parseItemLine('Basil'), { qty: null, unit: '', item: 'Basil' });
  assert.deepEqual(L.parseItemLine('  fresh  basil '), { qty: null, unit: '', item: 'fresh basil' });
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

test('a dinner written as just "pizza" is a pizza night; "pizza at Anna\'s" is not', () => {
  for (const t of ['pizza', 'Pizza', 'pizzas', 'Pizza night', 'homemade pizza', ' pizza! ']) assert.equal(L.isPizzaText(t), true, t);
  for (const t of ['Pizza at Anna\'s', 'leftover pizza', 'pizza dough', '']) assert.equal(L.isPizzaText(t), false, t);
  const id = (d, who) => 'day:' + L.mealId('2026-W42:' + d, who, 'dinner');
  const byKey = {
    [id('fri', 'paul')]: { type: 'day', kind: 'text', text: 'pizza' },
    [id('sat', 'paul')]: { type: 'day', kind: 'text', text: 'Pizza at Anna\'s' },
  };
  assert.deepEqual(L.toppingNights('2026-W42', byKey), { pizza: 1, flammkuchen: 0 });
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

test('shopping: a Check line marked need is counted to buy until ticked', () => {
  const byKey = {
    'recipe:r': { id: 'r', title: 'Rice bowl', servings: 2, ingredients: [{ qty: 200, unit: 'g', item: 'rice', aisle: 'pasta' }, { qty: 1, unit: '', item: 'onion', aisle: 'produce' }] },
    'day:2026-W45:mon:paul:dinner': { kind: 'recipe', recipeId: 'r', servings: 2 },
  };
  let list = L.shoppingList('2026-W45', byKey);
  assert.equal(list.toBuy, 1);
  assert.equal(list.check[0].lines[0].need, false);
  byKey['tick:2026-W45|n:i:rice'] = { on: true };
  list = L.shoppingList('2026-W45', byKey);
  assert.equal(list.check[0].lines[0].need, true);
  assert.equal(list.toBuy, 2);
  byKey['tick:2026-W45|i:rice'] = { on: true };
  assert.equal(L.shoppingList('2026-W45', byKey).toBuy, 1);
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

test('a link names a week: #week=next, this or 2026-W50, as weeks from today', () => {
  assert.equal(L.linkWeekOffset('next', '2026-12-06'), 1);
  assert.equal(L.linkWeekOffset('this', '2026-12-06'), 0);
  assert.equal(L.linkWeekOffset('2026-W50', '2026-12-06'), 1); // a Sunday: next week
  assert.equal(L.linkWeekOffset('2026-W50', '2026-12-07'), 0); // the Monday after: this week
  assert.equal(L.linkWeekOffset('2026-W49', '2026-12-08'), -1);
  assert.equal(L.linkWeekOffset('2026-W53', '2026-12-27'), 1); // 2026 has a week 53
  assert.equal(L.linkWeekOffset('2027-W01', '2026-12-27'), 2);
  assert.equal(L.linkWeekOffset('2025-W53', '2025-06-01'), null); // 2025 has no week 53
  for (const bad of ['2026-W54', '2026-W00', '2026-w50', 'junk', '', null, undefined]) assert.equal(L.linkWeekOffset(bad, '2026-12-06'), null, String(bad));
  assert.equal(L.linkWeekOffset('2028-W10', '2026-12-06'), null); // more than a year away
});
