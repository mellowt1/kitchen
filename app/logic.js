/* Kitchen logic: pure functions, no DOM. Used by app.js in the browser and by the tests
 * in Node (test/logic.test.mjs), so the maths is checked without a browser.
 *
 *   dough      the New York dough calculator (Dough Guy thickness factors, Paul's base)
 *   pizza      when to mix for a pizza night
 *   weeks      ISO weeks, Monday first, like the Worker
 *   amounts    parse, scale and print ingredient amounts
 *   shopping   the week's list: planned recipes scaled by servings, combined per item, plus extras
 *   aisles     the shop's order and a guess from the item's name
 */
(function (root) {
  'use strict';

  /* ---------- Aisles, in the shop's order (worker/src/kitchen.js has the same keys) ---------- */
  const AISLES = [
    ['produce', 'Vegetables and fruit'],
    ['bread', 'Bread'],
    ['dairy', 'Dairy and eggs'],
    ['meat', 'Meat and fish'],
    ['vegetarian', 'Vegetarian'],
    ['pasta', 'Pasta and rice'],
    ['tins', 'Tins and jars'],
    ['baking', 'Baking'],
    ['spices', 'Spices and oils'],
    ['frozen', 'Frozen'],
    ['drinks', 'Drinks'],
    ['household', 'Household'],
    ['other', 'Other'],
  ];
  const AISLE_KEYS = AISLES.map((a) => a[0]);
  const AISLE_NAME = Object.fromEntries(AISLES);

  // Checked in this order, so "olive oil" is an oil before olives are a jar, "coconut milk"
  // is a tin before it is dairy and "black pepper" is a spice before it is a vegetable.
  // Words match whole, with an optional plural.
  const GUESS = [
    ['frozen', ['frozen', 'ice cream', 'ice cubes', 'frozen peas', 'fish fingers']],
    ['household', ['toilet paper', 'kitchen roll', 'paper towels', 'soap', 'detergent', 'bin bag', 'foil', 'cling film', 'baking paper', 'sponge', 'washing up liquid', 'dishwasher tablet', 'napkin', 'candle']],
    ['spices', ['salt', 'black pepper', 'peppercorn', 'white pepper', 'cumin', 'paprika', 'turmeric', 'curry powder', 'garam masala', 'cinnamon', 'dried oregano', 'oregano', 'dried thyme', 'chilli flakes', 'chili flakes', 'spice', 'olive oil', 'oil', 'vinegar', 'soy sauce', 'mustard', 'ketchup', 'mayonnaise', 'mayo', 'sesame', 'nutmeg', 'bay leaf', 'bay leaves', 'stock cube', 'fish sauce', 'sriracha', 'coriander seed', 'cardamom', 'fennel seed', 'ras el hanout', 'za\'atar', 'sumac', 'smoked paprika']],
    ['tins', ['tin', 'tinned', 'canned', 'can', 'jar', 'passata', 'tomato paste', 'tomato puree', 'chopped tomatoes', 'plum tomatoes', 'coconut milk', 'coconut cream', 'chickpea', 'kidney bean', 'black bean', 'cannellini', 'butter bean', 'borlotti', 'baked bean', 'lentil', 'stock', 'broth', 'pesto', 'olive', 'caper', 'tuna', 'sweetcorn', 'curry paste', 'peanut butter', 'jam', 'tahini', 'harissa', 'gherkin', 'sun dried tomato', 'soup']],
    ['baking', ['flour', 'bread flour', 'yeast', 'sugar', 'baking powder', 'baking soda', 'bicarbonate', 'vanilla', 'cocoa', 'chocolate', 'semolina', 'cornflour', 'cornstarch', 'oats', 'honey', 'maple syrup', 'icing sugar', 'almond', 'walnut', 'pine nut', 'raisin', 'nut']],
    ['vegetarian', ['tofu', 'tempeh', 'seitan', 'falafel', 'vegetarian', 'vegan', 'quorn', 'plant based', 'veggie burger', 'vegetarian mince']],
    ['meat', ['chicken', 'beef', 'pork', 'lamb', 'mince', 'bacon', 'sausage', 'ham', 'chorizo', 'salami', 'pancetta', 'prosciutto', 'turkey', 'fish', 'salmon', 'cod', 'prawn', 'shrimp', 'mussel', 'anchovy', 'anchovies', 'steak', 'duck', 'guanciale']],
    ['dairy', ['milk', 'butter', 'cheese', 'mozzarella', 'parmesan', 'parmigiano', 'cheddar', 'feta', 'ricotta', 'ricotta salata', 'yoghurt', 'yogurt', 'cream', 'creme fraiche', 'crème fraîche', 'sour cream', 'egg', 'mascarpone', 'halloumi', 'pecorino', 'gruyere', 'gruyère', 'burrata', 'gouda', 'goat cheese', 'paneer', 'quark']],
    ['pasta', ['pasta', 'spaghetti', 'penne', 'rigatoni', 'fusilli', 'linguine', 'tagliatelle', 'lasagne', 'lasagna', 'noodle', 'rice', 'basmati', 'risotto', 'arborio', 'couscous', 'quinoa', 'bulgur', 'orzo', 'gnocchi', 'macaroni', 'farfalle', 'pappardelle', 'udon', 'ramen']],
    ['bread', ['bread', 'baguette', 'roll', 'pita', 'pitta', 'tortilla', 'wrap', 'naan', 'bun', 'sourdough', 'ciabatta', 'croissant', 'focaccia', 'bagel', 'breadcrumbs', 'panko']],
    ['produce', ['onion', 'red onion', 'spring onion', 'shallot', 'garlic', 'ginger', 'tomato', 'cherry tomato', 'potato', 'sweet potato', 'carrot', 'pepper', 'bell pepper', 'spinach', 'lettuce', 'salad', 'rocket', 'cucumber', 'courgette', 'zucchini', 'aubergine', 'eggplant', 'mushroom', 'broccoli', 'cauliflower', 'cabbage', 'kale', 'leek', 'celery', 'lemon', 'lime', 'orange', 'apple', 'pear', 'banana', 'berry', 'berries', 'strawberry', 'strawberries', 'grape', 'avocado', 'chilli', 'chili', 'jalapeño', 'jalapeno', 'basil', 'parsley', 'coriander', 'cilantro', 'mint', 'dill', 'chives', 'rosemary', 'thyme', 'sage', 'green bean', 'pumpkin', 'squash', 'beetroot', 'fennel', 'asparagus', 'peas', 'pea', 'corn', 'radish', 'pak choi', 'bok choy', 'herb', 'fruit', 'vegetable', 'veg', 'mango', 'melon', 'sprout']],
    ['drinks', ['sparkling water', 'mineral water', 'juice', 'wine', 'beer', 'coffee', 'tea', 'soda', 'cola', 'lemonade', 'tonic', 'prosecco', 'oat milk drink']],
  ];
  const LETTER = 'a-z\\u00c0-\\u024f';
  const GUESS_RE = GUESS.map(([aisle, words]) => [aisle, words.map((w) => new RegExp(`(^|[^${LETTER}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(s|es)?(?=$|[^${LETTER}])`))]);

  function guessAisle(item) {
    const t = String(item || '').toLowerCase();
    if (!t.trim()) return 'other';
    for (const [aisle, res] of GUESS_RE) if (res.some((re) => re.test(t))) return aisle;
    return 'other';
  }

  /* ---------- Text (the same rules as the Worker) ---------- */
  function cleanLine(v, max) {
    const t = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    return max && t.length > max ? t.slice(0, max).trim() : t;
  }

  /* ---------- Recipe titles: capitals on the words that need them (the Worker has the same) ----------
   * "chickpea and spinach curry" -> "Chickpea and Spinach Curry", "seco de pollo" -> "Seco de Pollo",
   * "pasta alla norma" -> "Pasta alla Norma", "bucatini all'amatriciana" -> "Bucatini all'Amatriciana".
   * Small words stay small unless first, last or after a colon. BBQ, BLT and a few more are always
   * in capitals; any other word with a capital after its first letter (McCain) is kept as typed.
   * A title typed in capitals starts from lower case. Running it twice changes nothing. */
  const SMALL_WORDS = new Set([
    'a', 'an', 'the', 'and', 'n', 'but', 'or', 'nor', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'onto', 'per', 'to', 'via', 'vs', 'with',
    'al', 'alla', 'alle', 'allo', 'ai', 'agli', 'di', 'del', 'della', 'delle', 'dello', 'dei', 'degli', 'da', 'dalla', 'e', 'con',
    'de', 'la', 'las', 'los', 'el', 'y', 'en', 'à', 'au', 'aux', 'du', 'des', 'le', 'les', 'et',
    'met', 'van', 'het',
  ]);
  // Always in capitals, however they were typed.
  const UPPER_WORDS = new Set(['bbq', 'blt', 'kfc', 'pb&j', 'ny', 'nyc', 'uk', 'usa', 'gf', 'df', 'vg']);
  // l'orange, all'amatriciana; not the English 's of "Nell's".
  const ELISION = /^(\P{L}*)(l|d|all|dell|nell|sull|dall)(['’])(?![sS]$)(\p{L}.*)$/iu;
  // Hyphens (the two Unicode ones too) and slashes join the parts of a word.
  const JOINERS = /([-\u2010\u2011/])/u;
  const wordCore = (w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();
  // Upper case the letter a word starts with (not the h of 4th). Letters that would not come back
  // in lower case (ß, ı) and scripts with no capitals for titles (Georgian, the dž letters) stay.
  const capFirst = (w) => w.replace(/^([^\p{L}\p{N}]*)(\p{L})/u, (m, pre, c) => {
    const u = c.toUpperCase();
    return pre + (u.length === 1 && u.toLowerCase() === c && !/\p{Script=Georgian}|[\u01c4-\u01cc\u01f1-\u01f3]/u.test(c) ? u : c);
  });

  function titleWord(w, first, last) {
    const core = wordCore(w);
    if (!core) return w;
    if (/^['’]t$/i.test(w)) return w.toLowerCase(); // Dutch 't, as in "Hachee van 't Oosten"
    if (!first && !last && SMALL_WORDS.has(core)) return w.toLowerCase();
    if (UPPER_WORDS.has(core)) return w.toUpperCase();
    if (/\p{L}.*\p{Lu}/u.test(w)) return w; // McCain, all'Amatriciana: as typed
    const el = ELISION.exec(w);
    if (el) return el[1] + (first ? capFirst(el[2]) : el[2].toLowerCase()) + el[3] + capFirst(el[4]);
    if (/^ij\p{L}/u.test(core)) return w.replace(/ij/i, 'IJ'); // Dutch IJskoffie
    return capFirst(w);
  }

  // Typed in capitals: no lower-case letter after a letter, and at least three capitals after one
  // (TOM YUM, CHICKEN CURRY). BBQ and the like count neither way. The answer is then the same for
  // the formatted title, so a second run changes nothing.
  function typedInCaps(t) {
    const rest = t.split(/[ \-\u2010\u2011/]/u).filter((p) => !UPPER_WORDS.has(wordCore(p))).join(' ');
    if (/\p{L}\p{Ll}/u.test(rest)) return false;
    let n = 0;
    for (const m of rest.match(/\p{L}\p{Lu}+/gu) || []) n += [...m].length - 1;
    return n >= 3;
  }

  function titleCase(v) {
    let t = cleanLine(v);
    // İ as a plain I, so the title keeps its length.
    if (typedInCaps(t)) t = t.replace(/İ/g, 'I').toLowerCase();
    const words = t ? t.split(' ') : [];
    let lastWord = words.length - 1;
    while (lastWord > 0 && !/[\p{L}\p{N}]/u.test(words[lastWord])) lastWord--;
    let first = true;
    return words.map((w, i) => {
      const parts = w.split(JOINERS);
      const out = parts.map((p, j) => (j % 2 ? p : titleWord(p, first && j === 0, i === lastWord && j === parts.length - 1))).join('');
      if (/[\p{L}\p{N}]/u.test(w)) first = /:$/.test(w);
      return out;
    }).join(' ');
  }

  /* ---------- Weeks (ISO, Monday first) ---------- */
  const DAY_MS = 86400000;
  const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  const pad = (n) => String(n).padStart(2, '0');
  function localDate(d) {
    d = d || new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function addDays(date, n) {
    return new Date(Date.parse(date + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
  }
  function daysBetween(a, b) {
    return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY_MS);
  }
  function weekdayIndex(date) { // 0 Monday
    return (new Date(date + 'T00:00:00Z').getUTCDay() + 6) % 7;
  }
  function isoWeek(date) {
    const d = new Date(date + 'T00:00:00Z');
    const wd = (d.getUTCDay() + 6) % 7;
    const thu = new Date(d.getTime() + (3 - wd) * DAY_MS);
    const year = thu.getUTCFullYear();
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const mon1 = jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * DAY_MS;
    const n = 1 + Math.round((d.getTime() - wd * DAY_MS - mon1) / (7 * DAY_MS));
    return { week: `${year}-W${pad(n)}`, day: WEEKDAYS[wd], num: n };
  }
  function weekStart(week) {
    const m = /^(\d{4})-W(\d{2})$/.exec(week);
    const jan4 = new Date(Date.UTC(+m[1], 0, 4));
    const mon1 = jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * DAY_MS;
    return new Date(mon1 + (+m[2] - 1) * 7 * DAY_MS).toISOString().slice(0, 10);
  }
  /* The seven days of a week: [{ id, date, day, name, dayNum }] */
  function weekDays(week) {
    const mon = weekStart(week);
    return WEEKDAYS.map((d, i) => {
      const date = addDays(mon, i);
      return { id: week + ':' + d, date, day: d, short: DAY_NAMES[i].slice(0, 3), name: DAY_NAMES[i], dayNum: +date.slice(8) };
    });
  }
  const dayName = (date) => DAY_NAMES[weekdayIndex(date)];
  const dayMonth = (date) => `${+date.slice(8)} ${MONTHS[+date.slice(5, 7) - 1]}`;
  const longDate = (date) => `${dayName(date)} ${dayMonth(date)}`;
  function weekRange(week) {
    const a = weekStart(week);
    const b = addDays(a, 6);
    const ma = MONTHS[+a.slice(5, 7) - 1].slice(0, 3);
    const mb = MONTHS[+b.slice(5, 7) - 1].slice(0, 3);
    return ma === mb ? `${+a.slice(8)} to ${+b.slice(8)} ${mb}` : `${+a.slice(8)} ${ma} to ${+b.slice(8)} ${mb}`;
  }
  function dateOfDayId(id) {
    const [week, d] = id.split(':');
    return addDays(weekStart(week), WEEKDAYS.indexOf(d));
  }
  function dayIdOf(date) {
    const w = isoWeek(date);
    return w.week + ':' + w.day;
  }
  /* A week named in a link (#week=2026-W50, or next / this), as weeks from today's week.
   * null for anything else, a week that does not exist, or more than a year away. */
  function linkWeekOffset(target, today) {
    if (target === 'next') return 1;
    if (target === 'this') return 0;
    if (!/^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/.test(String(target)) || isoWeek(weekStart(target)).week !== target) return null;
    const by = daysBetween(weekStart(isoWeek(today).week), weekStart(target)) / 7;
    return Math.abs(by) <= 53 ? by : null;
  }

  /* ---------- Whose plan, which meal (the Worker has the same keys) ---------- */
  // A day record is one meal of one person: '<YYYY-Www>:<mon..sun>:<person>:<meal>'.
  // The old '<YYYY-Www>:<mon..sun>' was a dinner for both; the page turns it into two.
  const PEOPLE = ['paul', 'olivia'];
  const PERSON_NAME = { paul: 'Paul', olivia: 'Olivia' };
  const MEALS = ['breakfast', 'lunch', 'dinner'];
  const MEAL_NAME = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner' };
  const mealId = (dayId, who, meal) => dayId + ':' + who + ':' + meal;
  const isOldDayId = (id) => id.split(':').length === 2;

  /* ---------- Dough ---------- */
  const TF = { thin: 2.0345, regular: 2.3873, thick: 3.1135 }; // grams per square inch
  const BASE = { water: 62, yeast: 0.4, salt: 2.5, sugar: 2, oil: 3.3 }; // baker's percentages
  const GF = { ball: 1.1708, flour: 1.1717, water: 80 };
  const RES = 1.0075; // a little extra for what sticks to the bowl
  const DOUGH_DEFAULT = { size: 14, count: 2, thickness: 'regular', gf: false, night: null, tweaks: {}, toppings: { pizza: [], flammkuchen: [] } };
  const TWEAK_STEP = { water: 1, yeast: 0.1, salt: 0.1, sugar: 0.5, oil: 0.1, gfWater: 1 };
  const TWEAK_RANGE = { water: [40, 100], yeast: [0, 5], salt: [0, 6], sugar: [0, 10], oil: [0, 15], gfWater: [40, 110] };

  function pct(settings, k) {
    const t = (settings && settings.tweaks) || {};
    return typeof t[k] === 'number' ? t[k] : BASE[k];
  }

  function doughCalc(s) {
    s = Object.assign({}, DOUGH_DEFAULT, s || {});
    const p = { water: pct(s, 'water'), yeast: pct(s, 'yeast'), salt: pct(s, 'salt'), sugar: pct(s, 'sugar'), oil: pct(s, 'oil') };
    let ball = Math.PI * Math.pow(s.size / 2, 2) * TF[s.thickness];
    const sum = 100 + p.water + p.yeast + p.salt + p.sugar + p.oil;
    let flour = (s.count * ball) / (sum / 100) * RES;
    let waterPct = p.water;
    let waterKey = 'water';
    if (s.gf) {
      ball *= GF.ball;
      flour *= GF.flour;
      const t = (s.tweaks || {}).gfWater;
      waterPct = typeof t === 'number' ? t : GF.water;
      waterKey = 'gfWater';
    }
    const g = (x) => flour * x / 100;
    const rows = [
      { key: 'flour', label: s.gf ? 'Gluten free flour' : 'Bread flour', grams: flour, pct: 100 },
      { key: waterKey, label: s.gf ? 'Water, cold' : 'Water, under 15 °C', grams: g(waterPct), pct: waterPct, base: s.gf ? GF.water : BASE.water },
      { key: 'yeast', label: 'Active dry yeast', grams: g(p.yeast), pct: p.yeast, base: BASE.yeast },
      { key: 'salt', label: 'Salt', grams: g(p.salt), pct: p.salt, base: BASE.salt },
      { key: 'sugar', label: 'Sugar', grams: g(p.sugar), pct: p.sugar, base: BASE.sugar },
      { key: 'oil', label: 'Olive oil', grams: g(p.oil), pct: p.oil, base: BASE.oil },
    ];
    return { ball, flour, rows, settings: s };
  }

  // Grams as the page shows them: one decimal under 10 g, whole grams above.
  function grams(x) {
    return x < 10 ? String(Math.round(x * 10) / 10) : String(Math.round(x));
  }
  // The ball weight as the old artifact showed it: rounded to a tenth first, then to the gram
  // (4 of 14 inch regular: 367.496 g, shown as 368 g, as in the approved design).
  function ballGrams(x) {
    return String(Math.round(Math.round(x * 10) / 10));
  }
  function pctText(x) {
    return String(Math.round(x * 100) / 100) + '%';
  }

  const STEPS_NY = [
    'Chill the water to under 15 °C.',
    'Stir in the yeast.',
    'Add the flour and the oil, mix for 2 minutes.',
    'Add the sugar and the salt on low speed.',
    'Mix for 10 more minutes.',
    'Cover and rest for 1 to 3 hours.',
    'Shape into balls and seal the seam underneath.',
    'Refrigerate for 2 to 4 days, 3 is ideal.',
    'Bring to room temperature before shaping.',
  ];
  const STEPS_GF = [
    'Stir the yeast into cold water.',
    'Add the gluten free flour and the oil, mix for 2 minutes.',
    'Add the sugar and the salt, mix for 3 to 4 minutes.',
    'Refrigerate for 15 minutes.',
    'Oil your hands and shape the balls.',
    'Refrigerate for up to 48 hours.',
    'Bring to room temperature before use.',
  ];

  function bakeNote(thickness) {
    const start = 'oven at its highest, about 250 °C, preheat 45 to 60 minutes, ';
    if (thickness === 'thin') return start + 'bake 5 to 6 minutes.';
    if (thickness === 'thick') return start + 'then drop to 230 °C and bake 10 to 12 minutes.';
    return start + 'bake 6 to 8 minutes.';
  }

  /* ---------- Pizza night: when to mix ---------- */
  const MIX_DAYS = { regular: 3, gf: 1 }; // the Worker has the same

  function mixDate(night, gf) {
    return addDays(night, -(gf ? MIX_DAYS.gf : MIX_DAYS.regular));
  }

  /* What the pizza night card says. { title, body } */
  function pizzaPlan(night, gf, today) {
    if (!night) return { title: 'When is pizza night?', body: 'Pick the day and this tells you when to mix.', state: 'none' };
    const mix = mixDate(night, gf);
    const on = `Pizza on ${longDate(night)}.`;
    const toNight = daysBetween(today, night);
    if (toNight < 0) return { title: 'When is the next pizza night?', body: `The last one was ${longDate(night)}. Pick the next day.`, state: 'past' };
    if (toNight === 0) return { title: 'Pizza tonight', body: 'Take the dough out so it reaches room temperature before shaping.', state: 'tonight' };
    const range = gf
      ? 'Gluten free dough keeps up to 48 hours, so the day before is best.'
      : `Anywhere from ${dayName(addDays(night, -4))} to ${dayName(addDays(night, -2))} works.`;
    const toMix = daysBetween(today, mix);
    if (toMix > 0) return { title: `Mix on ${longDate(mix)}`, body: `${on} ${range}`, state: 'ahead' };
    if (toMix === 0) return { title: `Mix today, ${longDate(mix)}`, body: `${on} ${range}`, state: 'today' };
    if (!gf && toNight >= 2) return { title: `Mix today at the latest`, body: `${on} The best day was ${dayName(mix)}, two days ahead still works.`, state: 'late' };
    return { title: `Pizza on ${longDate(night)}`, body: 'Hope the dough is resting in the fridge. If not, mix it now: it still works, with less flavour.', state: 'late' };
  }

  /* Pizza nights the week needs to mix for today: the dough's date and pizza days. */
  function mixDueToday(nights, gf, today) {
    return nights.filter((n) => mixDate(n, gf) === today).sort()[0] || null;
  }

  /* ---------- Amounts ---------- */
  const FRACTIONS = { '½': 0.5, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 0.25, '¾': 0.75, '⅛': 0.125 };

  /* "1.5", "1,5", "1/2", "1 1/2", "½", "1½" -> number. "" -> null. Anything else -> NaN. */
  function parseQty(v) {
    let t = String(v == null ? '' : v).trim().replace(',', '.');
    if (!t) return null;
    let n = 0;
    const g = t.match(/^(\d*)\s*([½⅓⅔¼¾⅛])$/);
    if (g) return (g[1] ? +g[1] : 0) + FRACTIONS[g[2]];
    const mixed = t.match(/^(\d+)\s+(\d+)\/(\d+)$/);
    if (mixed) return +mixed[3] ? +mixed[1] + +mixed[2] / +mixed[3] : NaN;
    const frac = t.match(/^(\d+)\/(\d+)$/);
    if (frac) return +frac[2] ? +frac[1] / +frac[2] : NaN;
    if (!/^\d*\.?\d+$/.test(t)) return NaN;
    n = parseFloat(t);
    return n > 0 ? n : NaN;
  }

  /* ---------- What the Worker takes (the same rules as cleanRecipe in worker/src/kitchen.js) ---------- */
  // An amount as it is sent: none, or a number above 0 up to 100000. 0.0004 rounds to 0 and is refused.
  const qtyOk = (qty) => qty === null || (typeof qty === 'number' && Number.isFinite(qty) && qty > 0 && qty <= 100000);
  // One line the Worker's way: null when it is not text, is empty (unless that is allowed) or too long.
  function strictLine(v, max, allowEmpty) {
    if (typeof v !== 'string') return null;
    const t = cleanLine(v);
    return (!t && !allowEmpty) || t.length > max ? null : t;
  }
  const noteLines = (v) => v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

  /* Why the Worker would refuse this recipe, as a sentence for the page; '' when it takes it.
   * The form asks before it saves, and a refused recipe is explained with it. Keep it in step
   * with the Worker: every check there has its line here, in the same order. */
  function recipeProblem(it) {
    if (!it || typeof it !== 'object' || Array.isArray(it)) return 'This is not a recipe.';
    const typed = strictLine(it.title, 200);
    if (typed === null) return 'Give it a title, up to 200 characters.';
    const cased = titleCase(typed);
    const title = cased.length > 200 ? typed : cased;
    if (!Number.isInteger(it.servings) || it.servings < 1 || it.servings > 50) return 'Servings is a whole number from 1 to 50.';
    const time = it.time === undefined || it.time === null ? '' : strictLine(it.time, 40, true);
    if (time === null) return 'The time is too long. Keep it to 40 characters.';
    if (typeof it.veg !== 'boolean') return 'Vegetarian is either on or off.';
    if (!Array.isArray(it.ingredients) || it.ingredients.length > 80) return 'At most 80 ingredients.';
    const ingredients = [];
    for (let i = 0; i < it.ingredients.length; i++) {
      const g = it.ingredients[i];
      const n = i + 1;
      if (!g || typeof g !== 'object' || Array.isArray(g)) return `Row ${n} is not an ingredient.`;
      const qty = g.qty === undefined ? null : g.qty;
      if (!qtyOk(qty)) return `The amount on row ${n} must be from 0.001 to 100000.`;
      const unit = g.unit === undefined || g.unit === null ? '' : strictLine(g.unit, 20, true);
      if (unit === null) return `The unit on row ${n} is too long. Keep it to 20 characters.`;
      const item = strictLine(g.item, 120);
      if (item === null) return `Row ${n} needs an item, up to 120 characters.`;
      if (!AISLE_KEYS.includes(g.aisle)) return `Row ${n} needs an aisle.`;
      const group = g.group === undefined || g.group === null ? '' : strictLine(g.group, 60, true);
      if (group === null) return `The section name on row ${n} is too long. Keep it to 60 characters.`;
      const q = qty === null ? null : Math.round(qty * 1000) / 1000;
      ingredients.push(group ? { qty: q, unit, item, aisle: g.aisle, group } : { qty: q, unit, item, aisle: g.aisle });
    }
    if (!Array.isArray(it.steps) || it.steps.length > 40) return 'At most 40 steps. Join a few lines together.';
    const steps = [];
    for (let i = 0; i < it.steps.length; i++) {
      const s = strictLine(it.steps[i], 1000);
      if (s === null) return `Step ${i + 1} is empty or too long. Keep a step to 1000 characters.`;
      steps.push(s);
    }
    const notes = it.notes === undefined || it.notes === null ? '' : typeof it.notes === 'string' ? noteLines(it.notes) : null;
    if (notes === null || notes.length > 4000) return 'The notes are too long. Keep them to 4000 characters.';
    if (JSON.stringify({ title, servings: it.servings, time, veg: it.veg, ingredients, steps, notes }).length > 60000) return 'This recipe is too long to save. Shorten the method or the notes.';
    return '';
  }

  const UNIT_SYNONYMS = {
    g: ['g', 'gr', 'gram', 'grams', 'gramme', 'grammes', 'gm'], kg: ['kg', 'kilo', 'kilos', 'kilogram', 'kilograms'],
    ml: ['ml', 'millilitre', 'millilitres', 'milliliter', 'milliliters'], l: ['l', 'litre', 'litres', 'liter', 'liters', 'ltr'],
    cl: ['cl'], dl: ['dl'],
    tbsp: ['tbsp', 'tbs', 'tablespoon', 'tablespoons', 'el'], tsp: ['tsp', 'teaspoon', 'teaspoons', 'tl'],
    cup: ['cup', 'cups', 'c'], piece: ['piece', 'pieces', 'pc', 'pcs'],
  };
  // Counted units read one or many by the amount: "½ cup", "1 cup", "2 cups", "3 pieces".
  const COUNTED = { cup: ['cup', 'cups'], piece: ['piece', 'pieces'] };
  const UNIT_OF = {};
  for (const [u, list] of Object.entries(UNIT_SYNONYMS)) for (const s of list) UNIT_OF[s] = u;
  function normUnit(u) {
    const t = String(u || '').trim().toLowerCase().replace(/\.$/, '');
    return UNIT_OF[t] || t;
  }
  const METRIC = { g: ['g', 1], kg: ['g', 1000], ml: ['ml', 1], l: ['ml', 1000], cl: ['ml', 10], dl: ['ml', 100] };

  function num(n, metric) {
    if (!(n > 0)) return '';
    if (metric) return n < 10 ? String(Math.round(n * 10) / 10) : String(Math.round(n));
    const whole = Math.floor(n + 1e-9);
    const rest = n - whole;
    if (rest < 0.03) return String(whole);
    for (const [glyph, v] of Object.entries(FRACTIONS)) {
      if (Math.abs(rest - v) < 0.03) return (whole ? whole : '') + glyph;
    }
    return String(n >= 10 ? Math.round(n) : Math.round(n * 100) / 100);
  }

  /* An amount with its unit, as a recipe shows it: "2 tins", "400 ml", "1½ tsp", "3". */
  function amountText(qty, unit) {
    if (qty == null) return String(unit || '').trim();
    const u = String(unit || '').trim();
    const n = normUnit(u);
    if (n === 'g' && qty >= 1000) return num(qty / 1000, true) + ' kg';
    if (n === 'ml' && qty >= 1000) return num(qty / 1000, true) + ' l';
    const q = num(qty, !!METRIC[n]);
    if (COUNTED[n]) return q + ' ' + COUNTED[n][qty > 1 + 1e-9 ? 1 : 0];
    return u ? q + ' ' + u : q;
  }

  /* A recipe's ingredients in their sections, in order: [{ group, items }]. An ingredient
   * without a group is in the unnamed section ''. */
  function ingredientGroups(list) {
    const out = [];
    for (const g of list || []) {
      const name = String(g.group || '').trim();
      const last = out[out.length - 1];
      if (last && last.group === name) last.items.push(g);
      else out.push({ group: name, items: [g] });
    }
    return out;
  }

  function scale(qty, factor) {
    return qty == null ? null : qty * factor;
  }

  /* ---------- Shopping ---------- */
  // The key a line is ticked under: the item's name before any comma or bracket, lower case.
  function itemKey(item) {
    const t = String(item || '').toLowerCase().replace(/\(.*?\)/g, ' ').split(',')[0].replace(/[|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    return (t || String(item || '').toLowerCase().replace(/[|\s]+/g, ' ').trim()).slice(0, 100);
  }
  function itemName(item) {
    const t = String(item || '').replace(/\(.*?\)/g, ' ').split(',')[0].replace(/\s+/g, ' ').trim() || String(item || '').trim();
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  /* Add up amounts that share a unit: grams with kilos, millilitres with litres. */
  function sumText(parts) {
    const buckets = new Map(); // base unit -> { qty, label }
    let bare = false;
    for (const { qty, unit } of parts) {
      if (qty == null) { bare = true; continue; }
      const n = normUnit(unit);
      const m = METRIC[n];
      const base = m ? m[0] : n.replace(/(es|s)$/, '');
      const add = m ? qty * m[1] : qty;
      const b = buckets.get(base);
      if (b) b.qty += add;
      else buckets.set(base, { qty: add, label: m ? m[0] : String(unit || '').trim() });
    }
    const out = [...buckets.values()].map((b) => amountText(b.qty, b.label));
    if (!out.length && bare) return '';
    return out.join(' + ');
  }

  // Never on the list: water from the tap, and what was cooked before.
  const NEVER_RE = /^(?:(?:cold|hot|warm|lukewarm|boiling|ice|iced|tap|filtered)\s+)?water$|^leftover/;
  // In the house as a rule until set otherwise (a staple record with on: false).
  const STAPLES = ['i:salt', 'i:sea salt', 'i:fine salt', 'i:kosher salt', 'i:pepper', 'i:black pepper', 'i:ground black pepper'];
  // Aisles of things that keep: checked at home, not bought every week.
  const PANTRY = ['pasta', 'tins', 'baking', 'spices', 'other'];
  // The nights that bring their own toppings (worker/src/kitchen.js has the same keys).
  const TOPPING_NIGHTS = ['pizza', 'flammkuchen'];
  const NIGHT_NAME = { pizza: 'Pizza night', flammkuchen: 'Flammkuchen' };
  // A dinner written as just "pizza" (or "pizza night", "homemade pizzas") is a pizza night:
  // the sheet saves it as one, and older written ones count too. "Pizza at Anna's" stays text.
  const PIZZA_TEXT_RE = /^(?:home\s?made\s+)?pizzas?(?:\s+night)?[.!]*$/i;
  const isPizzaText = (t) => PIZZA_TEXT_RE.test(String(t || '').trim());
  const isPizzaNight = (rec) => !!rec && (rec.kind === 'pizza' || (rec.kind === 'text' && isPizzaText(rec.text)));

  const isStaple = (key, byKey) => {
    const r = byKey['staple:' + key];
    return r ? !!r.on : STAPLES.includes(key);
  };
  // A dish as the list names it: "Seco de Pollo (Ecuadorian Chicken Stew)" -> "Seco de Pollo".
  const shortTitle = (t) => String(t || '').replace(/\s*\(.*?\)/g, '').trim() || String(t || '').trim();

  // How many pizza and flammkuchen nights the week has, in either plan. A flammkuchen night is a
  // meal whose recipe or written text says Flammkuchen; the dough's pizza night counts too.
  function toppingNights(week, byKey) {
    const at = { pizza: new Set(), flammkuchen: new Set() };
    for (const d of weekDays(week)) {
      for (const meal of MEALS) {
        for (const who of PEOPLE) {
          const rec = byKey['day:' + mealId(d.id, who, meal)];
          if (!rec) continue;
          if (isPizzaNight(rec)) at.pizza.add(d.date);
          const said = rec.kind === 'recipe' ? (byKey['recipe:' + rec.recipeId] || {}).title : rec.text;
          if (/flammkuchen/i.test(said || '')) at.flammkuchen.add(d.date);
        }
      }
    }
    const dough = byKey['dough:dough'];
    if (dough && dough.night && isoWeek(dough.night).week === week) at.pizza.add(dough.night);
    return { pizza: at.pizza.size, flammkuchen: at.flammkuchen.size };
  }

  // Units a typed line may start with, after its amount: "250 g mozzarella", "2 tins tomatoes".
  const LINE_UNITS = ['tin', 'tins', 'can', 'cans', 'jar', 'jars', 'pack', 'packs', 'packet', 'packets', 'bag', 'bags', 'ball', 'balls', 'bunch', 'bunches', 'clove', 'cloves', 'slice', 'slices', 'tub', 'tubs'];
  /* "250 g mozzarella", "250g mozzarella", "2 balls burrata", "Basil" -> { qty, unit, item }. */
  function parseItemLine(text) {
    const t = cleanLine(text, 200);
    const m = t.match(/^(\d+(?:[.,]\d+)?(?:\s+\d+\/\d+|\/\d+)?|\d*\s*[½⅓⅔¼¾⅛])\s*(.+)$/);
    const qty = m ? parseQty(m[1]) : null;
    if (!m || !(qty > 0)) return { qty: null, unit: '', item: t };
    const u = m[2].match(/^([A-Za-z]+)\.?\s+(.+)$/);
    if (u && (UNIT_OF[u[1].toLowerCase()] || LINE_UNITS.includes(u[1].toLowerCase()))) return { qty, unit: u[1].toLowerCase(), item: u[2] };
    return { qty, unit: '', item: m[2] };
  }

  /* The week's shopping list.
   *   week     'YYYY-Www'
   *   byKey    { 'recipe:<id>': recipe, 'day:<id>': day, 'extra:<id>': extra, 'tick:<id>': tick,
   *              'staple:<key>': staple, 'dough:dough': dough }
   * -> { buy, check: [{ aisle, name, lines: [{ key, name, qty, on, extraId, dishes }] }],
   *      groups (buy then check), staples: [{ key, name }], left, total, toBuy, dishes, dinners }
   * Buy is what goes bad (vegetables, meat, dairy...) and every item added by hand; Check is
   * what keeps (rice, tins, spices, sauces), to look for at home first. A staple is in the house
   * as a rule and only listed by name. Water never shows. */
  // Every planned recipe of the week, both plans, every meal. The same recipe for the same
  // meal in both plans is one pot, cooked once, at the larger of the two servings.
  function plannedRecipes(week, byKey) {
    const out = [];
    for (const d of weekDays(week)) {
      for (const meal of MEALS) {
        const pots = new Map(); // recipeId -> servings (null: the recipe's own)
        for (const who of PEOPLE) {
          const rec = byKey['day:' + mealId(d.id, who, meal)];
          if (!rec || rec.kind !== 'recipe') continue;
          const r = byKey['recipe:' + rec.recipeId];
          if (!r) continue;
          const srv = rec.servings || r.servings;
          pots.set(r.id, Math.max(pots.get(r.id) || 0, srv));
        }
        for (const [id, servings] of pots) out.push({ recipe: byKey['recipe:' + id], servings });
      }
    }
    return out;
  }

  function shoppingList(week, byKey) {
    const lines = new Map();
    const dishes = []; // what the list is for, in the order planned, each once
    const addDish = (d) => { if (d && !dishes.includes(d)) dishes.push(d); };
    const addPart = (item, aisle, qty, unit, dish) => {
      const key = 'i:' + itemKey(item);
      if (NEVER_RE.test(key.slice(2))) return;
      let l = lines.get(key);
      if (!l) {
        l = { key, name: itemName(item), aisle: AISLE_KEYS.includes(aisle) ? aisle : 'other', parts: [], dishes: [] };
        lines.set(key, l);
      }
      l.parts.push({ qty, unit });
      if (dish && !l.dishes.includes(dish)) l.dishes.push(dish);
    };
    for (const { recipe: r, servings } of plannedRecipes(week, byKey)) {
      const factor = servings && r.servings ? servings / r.servings : 1;
      const dish = shortTitle(r.title);
      addDish(dish);
      for (const g of r.ingredients || []) addPart(g.item, g.aisle, scale(g.qty, factor), g.unit, dish);
    }
    // Each pizza or flammkuchen night brings its toppings, once per night.
    const nights = toppingNights(week, byKey);
    const tops = (byKey['dough:dough'] || {}).toppings || {};
    for (const k of TOPPING_NIGHTS) {
      if (!nights[k]) continue;
      if (k === 'pizza' || !dishes.some((d) => /flammkuchen/i.test(d))) addDish(NIGHT_NAME[k]);
      for (const g of tops[k] || []) addPart(g.item, g.aisle, scale(g.qty, nights[k]), g.unit, NIGHT_NAME[k]);
    }
    for (const [k, x] of Object.entries(byKey)) {
      if (!k.startsWith('extra:') || x.week !== week) continue;
      lines.set('x:' + x.id, { key: 'x:' + x.id, name: x.text, aisle: AISLE_KEYS.includes(x.aisle) ? x.aisle : 'other', qtyText: x.qty || '', extraId: x.id, at: x.updatedAt || 0, dishes: [] });
    }
    const all = [...lines.values()];
    const staples = all.filter((l) => !l.extraId && isStaple(l.key, byKey)).map((l) => ({ key: l.key, name: l.name })).sort((a, b) => a.name.localeCompare(b.name));
    const listed = all.filter((l) => l.extraId || !isStaple(l.key, byKey));
    let left = 0;
    let total = 0;
    let toBuy = 0;
    const section = (inIt) => {
      const groups = [];
      for (const [aisle, name] of AISLES) {
        const ls = listed.filter((l) => l.aisle === aisle && inIt(l)).map((l) => {
          const t = byKey['tick:' + week + '|' + l.key];
          // A Check line marked "need it" (tick 'n:<key>') is bought like the rest; its tick then means bought.
          const n = byKey['tick:' + week + '|n:' + l.key];
          return { key: l.key, name: l.name, qty: l.extraId ? l.qtyText : sumText(l.parts), on: !!(t && t.on), need: !!(n && n.on), extraId: l.extraId || null, dishes: l.dishes };
        }).sort((a, b) => a.name.localeCompare(b.name));
        if (ls.length) groups.push({ aisle, name, lines: ls });
      }
      return groups;
    };
    const buy = section((l) => !!l.extraId || !PANTRY.includes(l.aisle));
    const check = section((l) => !l.extraId && PANTRY.includes(l.aisle));
    for (const g of buy) for (const l of g.lines) { total++; if (!l.on) { left++; toBuy++; } }
    for (const g of check) for (const l of g.lines) { total++; if (!l.on) { left++; if (l.need) toBuy++; } }
    // Days with a dinner planned, in either plan.
    const dinners = weekDays(week).filter((d) => PEOPLE.some((p) => byKey['day:' + mealId(d.id, p, 'dinner')])).length;
    return { groups: buy.concat(check), buy, check, staples, left, total, toBuy, dishes, dinners };
  }

  /* A method step in parts, so the page can show amounts and timers where they are used:
   * "Sear the beef for 2 min" -> [{ text: 'Sear the ' }, { amt: '400 g beef' }, { text: ' for ' },
   * { timer: '2 min', secs: 120 }]. An amount is shown only when it is certain: one ingredient fits
   * the word, no other shares it ("rice" and "water, for the rice"), and it is the first step that
   * names it. Anything unclear stays plain text: no amount is better than a wrong one. */
  const TIMER_RE = /(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|to)\s*\d+(?:[.,]\d+)?)?\s*(minutes?|mins?|hours?|hrs?|hr|seconds?|secs?)\b/gi;
  const STEP_UNIT = 'kg|g|ml|l|tbsp|tsp';
  const WRITTEN_RE = new RegExp('(\\d+(?:[.,]\\d+)?)\\s*(' + STEP_UNIT + ')\\b(?=\\s+(?:of\\s+)?(?:the\\s+|their\\s+)?((?:\\S+\\s*){1,3}))', 'gi');
  const JUST_WRITTEN_RE = new RegExp('\\d\\s*(?:' + STEP_UNIT + ')\\s+(?:\\S+\\s+){0,2}$', 'i');
  const PARTLY_RE = /\b(half|rest|remaining|some|more|leftover|extra|a little|splash|dash(?:es)?|pinch)\b[^.,]*$/i;
  const LOOSE_RE = /^(minute|hour|fresh|whole|ground|lean|leftover|raw|large|small)s?$/;
  // As the last word of a longer name these fit too much ("sauce" for "soy sauce").
  const GENERIC_RE = /^(sticks?|leaf|leaves|cubes?|stalks?|berr(y|ies)|sauce|powder|dough|juice)$/;
  const wordRe = (w) => new RegExp('\\b' + w.replace(/(oes|es|s)$/, (m) => (m === 'oes' ? 'o' : '')).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:es|s)?\\b', 'i');
  const plainItem = (item) => String(item || '').toLowerCase().split(/[,(/]| or /)[0].trim();
  // The words that point at each ingredient and at no other one in the recipe.
  function stepWords(ings) {
    const names = ings.map((g) => plainItem(g.item));
    const alone = (w, i) => ings.every((g, j) => j === i || !(wordRe(w).test(names[j]) || wordRe(w).test(String(g.item || '').split(/, for /)[0])));
    return names.map((name, i) => {
      const ws = name.split(/\s+/);
      const meat = ings[i].aisle === 'meat' ? ws.filter((w) => w.length > 3 && !LOOSE_RE.test(w)) : [];
      return [...new Set([name, ws[ws.length - 1], ...meat])].filter((w) => w.length > 2 && (w === name || !GENERIC_RE.test(w)) && alone(w, i));
    });
  }
  function stepParts(recipe, at, factor = 1) {
    const steps = recipe.steps || [];
    const s = String(steps[at] || '');
    const ings = recipe.ingredients || [];
    const hits = []; // [start, end, part]
    const free = (a, b) => hits.every(([x, y]) => b <= x || a >= y);
    // Written in the step itself ("30 g of the butter"): it follows the servings. It belongs to an
    // ingredient by its name, or by being that very amount ("100 ml beer" for 100 ml of lager).
    for (const m of s.matchAll(WRITTEN_RE)) {
      const n = parseFloat(m[1].replace(',', '.'));
      const unit = m[2].toLowerCase();
      const known = ings.some((g) => (g.qty === n && g.unit === unit) || wordRe(plainItem(g.item).split(/\s+/).pop() || '-').test(m[3]));
      if (known) hits.push([m.index, m.index + m[0].length, { amt: amountText(scale(n, factor), unit) }]);
    }
    stepWords(ings).forEach((words, i) => {
      const g = ings[i];
      if (g.qty == null) return;
      for (const w of words) {
        const m = wordRe(w).exec(s);
        if (!m || !free(m.index, m.index + m[0].length)) continue;
        const before = s.slice(0, m.index);
        const seen = steps.slice(0, at).some((p) => words.some((x) => wordRe(x).test(p)));
        // "the steak garlic" is the garlic for the steak, so no steak amount there.
        const next = /^\s+([a-z]+)/i.exec(s.slice(m.index + m[0].length));
        const other = next && ings.some((x, j) => j !== i && wordRe(plainItem(x.item).split(/\s+/).pop()).test(next[1]));
        if (!seen && !other && !JUST_WRITTEN_RE.test(before) && !PARTLY_RE.test(before)) {
          hits.push([m.index, m.index + m[0].length, { amt: amountText(scale(g.qty, factor), /^pieces?$/.test(g.unit || '') ? '' : g.unit) + ' ' + m[0] }]);
        }
        break;
      }
    });
    TIMER_RE.lastIndex = 0;
    for (let m; (m = TIMER_RE.exec(s));) {
      if (!free(m.index, m.index + m[0].length)) continue;
      const n = parseFloat(m[1].replace(',', '.'));
      const u = m[2].toLowerCase();
      const secs = Math.round(n * (/^h/.test(u) ? 3600 : /^s/.test(u) ? 1 : 60));
      if (secs > 0 && secs <= 86400) hits.push([m.index, m.index + m[0].length, { timer: m[0], secs }]);
    }
    hits.sort((a, b) => a[0] - b[0]);
    const out = [];
    let from = 0;
    for (const [a, b, part] of hits) {
      if (a > from) out.push({ text: s.slice(from, a) });
      out.push(part);
      from = b;
    }
    if (from < s.length) out.push({ text: s.slice(from) });
    return out;
  }

  const api = {
    stepParts,
    AISLES, AISLE_KEYS, AISLE_NAME, guessAisle, cleanLine, titleCase,
    WEEKDAYS, DAY_NAMES, MONTHS, localDate, addDays, daysBetween, isoWeek, weekStart, weekDays, dayName, dayMonth, longDate, weekRange, dateOfDayId, dayIdOf, linkWeekOffset,
    PEOPLE, PERSON_NAME, MEALS, MEAL_NAME, mealId, isOldDayId, plannedRecipes,
    TF, BASE, GF, RES, DOUGH_DEFAULT, TWEAK_STEP, TWEAK_RANGE, doughCalc, grams, ballGrams, pctText, STEPS_NY, STEPS_GF, bakeNote,
    MIX_DAYS, mixDate, pizzaPlan, mixDueToday,
    parseQty, qtyOk, recipeProblem, normUnit, amountText, ingredientGroups, scale, itemKey, itemName, sumText, shoppingList,
    STAPLES, PANTRY, TOPPING_NIGHTS, NIGHT_NAME, isPizzaText, isPizzaNight, isStaple, shortTitle, toppingNights, parseItemLine,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KitchenLogic = api;
})(typeof self !== 'undefined' ? self : this);
