/* Kitchen. A recipe book: choose by what you crave, cook one step at a time, and pizza dough.
 * Vanilla, no build step. The maths lives in logic.js, the pictures in plates.js.
 *
 * Data flow (the same as the to-do app)
 *   Every record (a recipe, a dinner cooked, a tick, the dough settings) lives in
 *   localStorage and is shown at once. A change is an op on one record, kept in a queue
 *   (one op per record, the latest wins) and sent in a debounced batch. The screen shows
 *   the last server copy with the queue laid on top, so offline changes show at once and
 *   survive a reload. While visible the page polls with ?since=<rev>, which costs nothing
 *   when nothing moved. The Worker merges per record, newest updatedAt wins, so two
 *   phones editing different things never lose each other's work.
 *   An op the Worker refuses is not sent again and never dropped: it leaves the queue for a
 *   list of its own (refused), kept like the queue, and the sync pill opens that list.
 *   A batch the Worker refuses as a whole is halved until the op that cannot go is alone.
 *   A request with no answer is given up after 15 s; the next poll sends what is waiting.
 */
(() => {
  'use strict';

  const L = self.KitchenLogic;
  const P = self.KitchenPlates;
  const DEBOUNCE = 1000;
  const POLL = 10000;
  const NET_MS = 15000; // a request with no answer by then is given up
  const MAX_BATCH = 200;
  const MAX_BODY = 150000;
  const TOAST_MS = 4000;
  const CODE_RE = /^[a-z0-9]{16}$/;

  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const isLocal = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const apiParam = params.get('api') || '';
  const API = (/^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)/.test(apiParam)
    ? apiParam
    : isLocal ? 'http://localhost:8787' : 'https://paul-hub.paul-o-a04.workers.dev').replace(/\/+$/, '');
  // The kit's motion lives in app.css: one curve, and the timings (150ms each under reduced motion).
  const kitMs = (name, fallback) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)) || fallback;
  const kitEase = () => getComputedStyle(document.documentElement).getPropertyValue('--ease').trim() || 'ease-out';

  /* ---------- Storage (every access guarded; private mode can throw) ---------- */
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full or blocked */ } },
  };

  /* ---------- The code in the link (the kitchen's own; never the to-do's) ---------- */
  let code = (params.get('c') || '').trim().toLowerCase();
  if (CODE_RE.test(code)) {
    store.set('kitchen.code', code);
  } else {
    code = store.get('kitchen.code') || '';
    if (CODE_RE.test(code)) {
      // Put it back in the address, so Add to Home Screen keeps it.
      params.set('c', code);
      history.replaceState(null, '', location.pathname + '?' + params.toString() + location.hash);
    }
  }
  if (!CODE_RE.test(code)) {
    $('nocode').hidden = false;
    return;
  }
  $('app').hidden = false;

  const KEY = 'kitchen.v1.' + code;
  const ui = Object.assign({ tab: 'recipes' }, store.get('kitchen.ui') || {});
  if (ui.tab !== 'dough') ui.tab = 'recipes'; // the Week and Shopping tabs are gone
  for (const k of ['vegOnly', 'who', 'bookMode', 'flipAt', 'topKind', 'group']) delete ui[k]; // choices from older versions
  const saveUi = () => store.set('kitchen.ui', ui);
  const WHO = L.PEOPLE[0]; // whose dinners these are: a day record carries the name
  const askedWho = params.get('p');

  /* Views: which screens and sheets get opened, counted on this phone per day and sent to paul-hub
   * in one small beacon when the app is hidden (POST /api/views/:code, text/plain, no preflight).
   * Names only, never content. Nothing is sent without a code, so other people's phones send nothing.
   * Counts wait in localStorage until a beacon is queued; at most 60 names a day, 8 days kept.
   *
   *   Views.view('sheet:edit')   count one opening
   *   Views.flush()              send what is waiting now (called on hide)
   *
   * ADAPT per app: APP, the storage KEY's prefix, hub() (the hub base URL the app already uses),
   * code() (the code the app already has, or '' when it has none), who() ('' except Kitchen).
   * Kitchen: counted in setTab (recipes, dough), recipeScreen (panel:recipe, panel:recipe-form, search),
   * pickCraving (craving:<name>),
   * openSheet (sheet:refused) and openCook (cook). */
  const Views = (() => {
    const APP = 'kitchen';                     // todo | morning | lift | kitchen | feeling | door
    const KEY = APP + '.views';                // apps on one origin share localStorage: keep the app in the key
    const hub = () => API;
    // The kitchen's own code as remembered above (the app's `code` is shadowed in here).
    const code = () => { const c = store.get('kitchen.code'); return CODE_RE.test(c || '') ? c : ''; };
    // Whose phone: the person the link names with ?p=; '' when it names no one.
    const who = () => (L.PEOPLE.includes(askedWho) ? askedWho : '');
    const MAX_NAMES = 60, KEEP_DAYS = 8;
    const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
    const save = (v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} };
    function view(name) {
      if (!/^[a-z0-9][a-z0-9:._-]{0,39}$/.test(name)) return;
      const all = load(), d = today(), day = all[d] || (all[d] = {});
      if (!(name in day) && Object.keys(day).length >= MAX_NAMES) return;
      day[name] = Math.min((day[name] || 0) + 1, 2000);
      const keep = Object.keys(all).sort().slice(-KEEP_DAYS);
      save(Object.fromEntries(keep.map((k) => [k, all[k]])));
    }
    function flush() {
      const c = code(), days = load();
      if (!c || !Object.keys(days).length || !navigator.sendBeacon) return;
      const body = JSON.stringify(who() ? { app: APP, who: who(), days } : { app: APP, days });
      try { if (navigator.sendBeacon(`${hub()}/api/views/${encodeURIComponent(c)}`, new Blob([body], { type: 'text/plain' }))) save({}); } catch {}
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush(); else view('open');
    });
    view('open');
    return { view, flush };
  })();

  const saved = store.get(KEY);
  const st = saved && typeof saved === 'object'
    ? { server: saved.server || {}, rev: saved.rev || 0, seen: saved.seen === true, queue: Array.isArray(saved.queue) ? saved.queue : [], away: Array.isArray(saved.away) ? saved.away : [],
      refused: Array.isArray(saved.refused) ? saved.refused.filter((o) => o && typeof o.type === 'string' && o.item && typeof o.item === 'object') : [] }
    : { server: {}, rev: 0, seen: false, queue: [], away: [], refused: [] };
  const save = () => store.set(KEY, st);
  // Nothing has ever come from the Worker on this phone (seen: a kitchen that answered while
  // still empty, at rev 0). Until then the screens say so, and do not invite filling an
  // empty kitchen that may not be empty.
  const notYet = () => !st.seen && st.rev === 0;
  const waitNote = () => (!navigator.onLine ? 'Offline. The kitchen opens once you are back online.'
    : pollFails ? "Can't reach the kitchen yet. Still trying." : 'Opening the kitchen.');

  /* ---------- Model ---------- */
  let db = {}; // 'type:id' -> record, the server copy with the queue on top
  const keyOf = (type, id) => type + ':' + id;
  const opKey = (o) => keyOf(o.type, o.item.id);

  function computeView() {
    const m = Object.assign({}, st.server);
    for (const o of st.queue) {
      if (o.op === 'delete') delete m[opKey(o)];
      else m[opKey(o)] = o.item;
    }
    db = m;
  }

  let lastStamp = 0;
  const MIN_TIME = Date.UTC(2020, 0, 1) + 1;
  function stamp() {
    lastStamp = Math.max(Date.now(), MIN_TIME, lastStamp + 1);
    return lastStamp;
  }

  function newId() {
    const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (const x of crypto.getRandomValues(new Uint8Array(16))) s += a[x % 36];
    return s;
  }

  const upsertOp = (type, item) => ({ op: 'upsert', type, item: Object.assign({}, item, { type, updatedAt: stamp() }) });
  const deleteOp = (type, id) => ({ op: 'delete', type, item: { id, updatedAt: stamp() } });

  function enqueue(ops) {
    const had = st.refused.length;
    for (const op of ops) {
      st.queue = st.queue.filter((o) => opKey(o) !== opKey(op));
      st.queue.push(op);
      // A refused change gives way to a newer one on the same record. Not a recipe: that holds
      // what was typed, and stays until it is saved from its own form or discarded.
      if (op.type !== 'recipe') st.refused = st.refused.filter((o) => opKey(o) !== opKey(op));
    }
    save();
    computeView();
    renderAll();
    if (st.refused.length !== had) drawRefused();
    scheduleFlush();
  }
  const put = (type, item) => enqueue([upsertOp(type, item)]);

  const recipe = (id) => db[keyOf('recipe', id)];
  const dayRec = (id) => db[keyOf('day', id)];
  // A dinner of his own, planned (until Dec 2026) or cooked; the kept meals of the old second plan are not.
  const planned = (r) => r.type === 'day' && L.PEOPLE.includes(r.id.split(':')[2]);
  const dough = () => Object.assign({}, L.DOUGH_DEFAULT, db['dough:dough'] || {}, { id: 'dough' });
  const recipes = () => Object.values(db).filter((r) => r.type === 'recipe').sort((a, b) => a.title.localeCompare(b.title));

  const today = () => L.localDate();
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  /* ---------- Rendering helpers ---------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const plateHtml = P.plateHtml;
  // 'Up to' times: 50 min, 1 h 30 min.
  const long = (m) => (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''));
  const START_BEFORE = 'start the day before';
  // How long it really takes, waiting included; '' when no time is written.
  function timeText(r) {
    const t = L.needs(r);
    return t ? long(t.min) : r.time || '';
  }
  // The line under a name: what it is, and whether tonight is too late.
  function subText(r, more) {
    const t = L.needs(r);
    const s = [L.subTitle(r.title), t && t.ahead ? START_BEFORE : '', more].filter(Boolean).join(', ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  /* ---------- Tabs ---------- */
  function renderTabs() {
    for (const t of ['recipes', 'dough']) $('v-' + t).classList.toggle('on', ui.tab === t);
    for (const b of document.querySelectorAll('.nav [data-tab]')) {
      if (b.dataset.tab === ui.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    // What stands at the foot of the screen (app.css): the bar on Home and Dough, Cook on a recipe.
    $('app').dataset.screen = ui.tab === 'dough' ? 'dough' : screen;
  }

  // Home, tapped on Home, goes back to its start.
  function setTab(t) {
    if (ui.tab === t) {
      if (t === 'recipes' && filtered()) { clearPicks(); renderRecipes(); }
      window.scrollTo(0, 0);
      return;
    }
    Views.view(t);
    ui.tab = t;
    saveUi();
    renderTabs();
    window.scrollTo(0, 0);
  }

  /* ---------- Icons ---------- */
  // The kit's glyphs (PAUL AGENTS/kit-icons/icons.svg) that the app draws from here; index.html's
  // sprite holds the rest. Generated: npm run icons-check -- --fix. Don't edit between the lines.
  const KIT = {
    // kit:begin
      'plus': '<path d="M12 5v14M5 12h14"/>',
      'minus': '<path d="M5 12h14"/>',
      'clock': '<circle cx="12" cy="12" r="8.25"/><path d="M12 7.5V12l3 2"/>',
      'close': '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
      'chev-left': '<path d="M15 5.5L8.5 12l6.5 6.5"/>',
      'edit': '<path d="M15 5l4 4L9.5 18.5H5.5v-4zM13 7l4 4"/>',
      'play': '<path d="M8.5 5.5v13l10.5-6.5z" fill="currentColor"/>',
    // kit:end
  };
  // A camera: the kit has none.
  const CAMERA = '<svg data-art width="24" height="24" viewBox="0 0 24 24" class="ico" aria-hidden="true"><path d="M4.5 7.5h3L9 5h6l1.500 2.500h3a1.500 1.500 0 0 1 1.500 1.500v8.500a1.500 1.500 0 0 1-1.500 1.500h-15A1.500 1.500 0 0 1 3 17.500V9a1.500 1.500 0 0 1 1.500-1.500z"/><circle cx="12" cy="13" r="3.500"/></svg>';
  const kitSvg = (name, size, cls = 'ico') => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" class="${cls}" aria-hidden="true">${KIT[name]}</svg>`;

  /* ---------- Sheet ---------- */
  let sheet = null; // { kind, ... }
  let sheetOpener = null;

  // Overlays slide away instead of vanishing: 'closing' plays the way out over --t-exit (a fade
  // under reduced motion), then it is hidden.
  function leave(el, done) {
    el.classList.add('closing');
    return setTimeout(() => { el.classList.remove('closing'); done(); }, kitMs('--t-exit', 200));
  }
  let sheetOut = 0;
  function openSheet(state, html) {
    if (!undoFn) hideToast(); // a plain note would sit over the sheet; one with Undo stays
    clearTimeout(sheetOut);
    $('sheet').classList.remove('closing');
    sheet = state;
    Views.view('sheet:' + state.kind);
    sheetOpener = document.activeElement;
    $('sheetBody').innerHTML = html;
    $('sheet').hidden = false;
    document.querySelector('.sheet').focus({ preventScroll: true });
  }
  function closeSheet() {
    if (!sheet) return;
    sheet = null;
    sheetOut = leave($('sheet'), () => { $('sheet').hidden = true; $('sheetBody').innerHTML = ''; });
    if (sheetOpener && document.contains(sheetOpener)) sheetOpener.focus({ preventScroll: true });
  }

  const sheetHead = (title) => `<div class="sheet-head"><h2 id="sheetTitle">${esc(title)}</h2><button type="button" class="icon" data-close aria-label="Close">${kitSvg('close', 24)}</button></div>`;

  // The dishes made most often, the latest first among equals.
  function mostCooked(n) {
    const seen = new Map(); // recipeId -> [times, last]
    for (const r of Object.values(db)) {
      if (!planned(r) || r.kind !== 'recipe' || !recipe(r.recipeId)) continue;
      const x = seen.get(r.recipeId) || [0, 0];
      seen.set(r.recipeId, [x[0] + 1, Math.max(x[1], r.updatedAt || 0)]);
    }
    return [...seen].sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]).slice(0, n).map(([id]) => recipe(id));
  }

  /* ---------- Recipes ---------- */
  let openRecipe = null; // id of the recipe on screen
  let confirmDelete = false;
  let editing = undefined; // undefined: no form; null: a new recipe; id: editing that one

  // Home and the search keep their place, so Back comes to the same spot.
  const placeOf = { home: 0, search: 0 };
  let screen = 'home'; // home, search, view or form
  let from = 'home'; // where a recipe was opened: home or search
  let shownAt = ''; // for Views: 'view:<recipe id>', 'form', 'search' or 'home', as last shown
  function recipeScreen(which) {
    // Views: a recipe opened from the list, or the form; not the way back from the form.
    const at = which === 'view' ? 'view:' + openRecipe : which;
    if (at !== shownAt && which !== 'home' && !(which === 'view' && shownAt === 'form')) Views.view(which === 'view' ? 'panel:recipe' : which === 'search' ? 'search' : 'panel:recipe-form');
    shownAt = at;
    if (screen in placeOf && which !== screen) placeOf[screen] = window.scrollY;
    if (which in placeOf) from = which;
    screen = which;
    $('recipesHome').hidden = which !== 'home';
    $('recipeSearch').hidden = which !== 'search';
    $('recipeView').hidden = which !== 'view';
    $('recipeForm').hidden = which !== 'form';
    renderTabs();
    window.scrollTo(0, placeOf[which] || 0);
  }

  /* Home: what you are craving, how long you have, and the dishes as big pictures. With nothing
   * picked it shows what is cooked most and a few others, new ones every day. */
  const picks = { craving: '', max: 0, veg: false }; // for this visit only
  const filtered = () => !!(picks.craving || picks.max || picks.veg);
  const clearPicks = () => Object.assign(picks, { craving: '', max: 0, veg: false });
  const inTime = (r) => { const t = L.needs(r); return !!t && !t.ahead && t.min <= picks.max; };
  // A dish first, then what goes with one; cooked most, then the ones with a photo.
  function inOrder(list) {
    const often = mostCooked(1000);
    const place = (r) => { const i = often.indexOf(r); return (L.isMeal(r) ? 0 : 10000) + (i >= 0 ? i : hasPicture(r) ? 2000 : 3000); };
    return list.map((r) => [place(r), r]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  }
  // The same six all day, others tomorrow; spread over the alphabet, so names alike are not together.
  function somethingElse(all, not) {
    const day = Math.floor(Date.parse(today()) / 864e5);
    const pool = all.filter((r) => !not.includes(r) && L.isMeal(r) && hasPicture(r));
    const n = Math.min(6, pool.length);
    const far = Math.floor(pool.length / n);
    return Array.from({ length: n }, (_, i) => pool[(day + i * far) % pool.length]);
  }
  const nameHtml = (r) => `<span class="name">${esc(L.shortTitle(r.title))}</span>`;
  function cardHtml(r) {
    const sub = subText(r);
    return `<li><button type="button" class="card" data-recipe="${r.id}">${P.wideHtml(r)}<span class="card-top">${nameHtml(r)}<span class="min">${esc(timeText(r))}</span></span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</button></li>`;
  }
  const smallHtml = (r) => `<li><button type="button" class="small" data-recipe="${r.id}">${P.wideHtml(r)}${nameHtml(r)}<span class="sub">${esc(timeText(r))}</span></button></li>`;
  const rowHtml = (r) => `<li><button type="button" class="row" data-recipe="${r.id}">${P.wideHtml(r)}<span class="row-text">${nameHtml(r)}<span class="sub">${esc([timeText(r), subText(r)].filter(Boolean).join(', '))}</span></span></button></li>`;
  // Sync redraws every few seconds: a part of the page is left alone when nothing on it changed,
  // so a row swiped sideways stays where it is.
  const drawn = {};
  function draw(id, html) {
    if (drawn[id] === html) return false;
    drawn[id] = html;
    $(id).innerHTML = html;
    return true;
  }
  function renderHome(all) {
    if (!all.length) {
      draw('cravings', '');
      $('chips').hidden = true;
      draw('recipeList', `<p class="none">${notYet() ? esc(waitNote()) : 'No recipes yet. Tap + to add one.'}</p>`);
      return;
    }
    $('chips').hidden = false;
    const groups = L.CRAVINGS.map((name) => [name, all.filter((r) => L.cravingsOf(r).includes(name))]).filter(([, list]) => list.length);
    if (picks.craving && !groups.some(([name]) => name === picks.craving)) picks.craving = '';
    draw('cravings', groups.map(([name, list]) => `<button type="button" class="craving" data-craving="${name}">${P.plateHtml(P.faceOf(name, list), true)}<span>${name}</span></button>`).join(''));
    for (const b of document.querySelectorAll('[data-craving]')) b.setAttribute('aria-pressed', String(b.dataset.craving === picks.craving));
    for (const b of document.querySelectorAll('[data-max]')) b.setAttribute('aria-pressed', String(Number(b.dataset.max) === picks.max));
    document.querySelector('[data-veg]').setAttribute('aria-pressed', String(picks.veg));
    if (filtered()) {
      let list = picks.craving ? groups.find(([name]) => name === picks.craving)[1] : all;
      if (picks.max) list = list.filter(inTime);
      if (picks.veg) list = list.filter((r) => r.veg);
      draw('recipeList', `<div class="head-row"><h2>${picks.craving || 'Dishes'} · ${list.length}</h2><button type="button" class="clear" data-clear>Clear</button></div>`
        + (list.length ? `<ul class="cards">${inOrder(list).map(cardHtml).join('')}</ul>` : '<p class="none">Nothing in your book fits all of that.</p>'));
      return;
    }
    const most = mostCooked(1000).filter(L.isMeal).slice(0, 4);
    const other = somethingElse(all, most);
    draw('recipeList', (most.length ? `<h2>You cook these most</h2><ul class="cards">${most.map(cardHtml).join('')}</ul>` : '')
      + (other.length ? `<h2>${most.length ? 'Something else' : 'Today'}</h2><ul class="smalls">${other.map(smallHtml).join('')}</ul>` : '')
      + `<button type="button" class="btn btn-soft all" data-all>All ${plural(all.length, 'recipe', 'recipes')}</button>`);
  }
  // Every recipe from A to Z; typing narrows it to a dish or an ingredient.
  function renderSearch(all) {
    const q = $('findRecipe').value.toLowerCase().trim();
    const { list, close } = q ? L.findRecipes(q, all) : { list: all, close: false };
    draw('foundList', (q && (close || !list.length) ? `<p class="none">No recipe with “${esc(q)}”.${list.length ? ' Closest:' : ''}</p>` : '')
      + (list.length ? `<ul class="rows">${list.map(rowHtml).join('')}</ul>` : ''));
  }
  function renderRecipes() {
    const all = recipes();
    renderHome(all);
    renderSearch(all);
    if (openRecipe !== null) {
      const r = recipe(openRecipe);
      if (!r) { openRecipe = null; if (editing === undefined) recipeScreen(from); return; }
      renderRecipeView(r);
    }
  }
  // A new pick fades in from the top of the list.
  function picked() {
    const y = window.scrollY;
    renderRecipes();
    $('recipeList').classList.remove('fresh');
    void $('recipeList').offsetWidth;
    $('recipeList').classList.add('fresh');
    window.scrollTo(0, Math.min(y, $('recipeList').offsetTop));
  }
  function pickCraving(name) {
    picks.craving = picks.craving === name ? '' : name;
    if (picks.craving) Views.view('craving:' + name.toLowerCase().replace(/ /g, '-'));
    picked();
  }

  /* ---------- Back, with a finger ---------- */
  // One screen back: from the form to its recipe, from a recipe to where it was opened, from the
  // search to Home, from cooking to the page under it (the cook is kept).
  function goBack() {
    if (!$('cook').hidden) closeCook(true);
    else if (screen === 'form') cancelForm();
    else if (screen === 'view') { openRecipe = null; recipeScreen(from); }
    else if (screen === 'search') { $('findRecipe').value = ''; recipeScreen('home'); }
  }
  const DIVS = { home: 'recipesHome', search: 'recipeSearch', view: 'recipeView', form: 'recipeForm' };
  let pull = null; // the finger that is down: { x, y, on, by, speed, ... }; on: it is a swipe back
  let gliding = false; // let go, and still on its way
  const pullTo = (px) => { for (const el of [$('app'), $('cook')]) el.style.setProperty('--pull', px + 'px'); };

  // Where a swipe may start. Not in a row that can itself go that way, nor in the field being typed in.
  function pullStart(e) {
    if (pull && pull.on) { pullEnd(false); return; } // a second finger
    pull = null;
    if (gliding || sheet || e.touches.length !== 1) return;
    const cook = !$('cook').hidden;
    const t = e.touches[0];
    // Cooking is wet hands: only from the edge, so a wipe across the step does nothing.
    if (cook ? t.clientX > 36 || $('cook').classList.contains('closing') : ui.tab !== 'recipes' || screen === 'home') return;
    if (e.target === document.activeElement && e.target.matches('input:not([type="checkbox"]), textarea')) return;
    if (!getSelection().isCollapsed) return;
    for (let el = e.target; el && el !== document.body; el = el.parentElement) if (el.scrollLeft > 0) return;
    pull = { x: t.clientX, y: t.clientY, at: e.timeStamp, last: t.clientX, speed: 0, by: 0, on: false, cook, screen };
  }
  function pullMove(e) {
    if (!pull) return;
    const t = e.touches[0];
    const dx = t.clientX - pull.x;
    const dy = Math.abs(t.clientY - pull.y);
    if (!pull.on) {
      if (Math.abs(dx) < 10 && dy < 10) return;
      if (dx < dy * 1.5 || !e.cancelable) { pull = null; return; } // scrolling, or the other way
      pull.on = true;
      pull.x = t.clientX; // from here, so the page does not jump
      pullShow();
    }
    e.preventDefault();
    pull.speed = (t.clientX - pull.last) / Math.max(1, e.timeStamp - pull.at);
    pull.last = t.clientX;
    pull.at = e.timeStamp;
    pull.by = Math.max(0, t.clientX - pull.x);
    pullTo(pull.by);
  }
  // The screen it goes back to lies under this one, at the place it was left.
  function pullShow() {
    pullTo(0);
    if (pull.cook) { $('cook').classList.add('pull'); return; }
    const back = screen === 'search' ? 'home' : screen === 'form' && editing && recipe(editing) ? 'view' : from;
    const under = back === 'view' && openRecipe !== editing ? null : $(DIVS[back]);
    pull.front = $(DIVS[screen]);
    pull.under = under;
    if (under) {
      const box = $('v-recipes').getBoundingClientRect();
      const at = placeOf[back] || 0;
      $('recipeList').classList.remove('fresh'); // or it would fade in again
      Object.assign(under.style, { top: box.top + window.scrollY - at + 'px', left: box.left + 'px', width: box.width + 'px' });
      under.style.setProperty('--at', at + 'px');
      under.classList.add('under');
      under.hidden = false;
      $('app').dataset.under = back;
    }
    pull.front.classList.add('front');
    $('app').classList.add('pull');
  }
  function pullEnd(go) {
    const p = pull;
    pull = null;
    if (!p || !p.on) return;
    gliding = true;
    const all = [$('app'), $('cook')];
    for (const el of all) el.classList.add('glide');
    pullTo(go ? window.innerWidth : 0);
    setTimeout(() => {
      gliding = false;
      // Sync may have taken the screen away in the meantime (deleted on the other phone).
      const here = p.cook ? !$('cook').hidden : $('cook').hidden && screen === p.screen;
      for (const el of all) { el.classList.remove('glide', 'pull'); el.style.removeProperty('--pull'); }
      if (p.front) p.front.classList.remove('front');
      if (p.under) {
        p.under.classList.remove('under');
        p.under.removeAttribute('style');
        delete $('app').dataset.under;
        if (here && !go) p.under.hidden = true;
      }
      if (here && go) goBack();
    }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : kitMs('--slow', 280));
  }
  document.addEventListener('touchstart', pullStart, { passive: true });
  document.addEventListener('touchmove', pullMove, { passive: false }); // it holds the page still once it is a swipe
  document.addEventListener('touchend', (e) => {
    if (!pull) return;
    const speed = e.timeStamp - pull.at > 100 ? 0 : pull.speed; // px per ms; a finger that waited has none
    pullEnd(speed > 0.4 || (speed > -0.2 && pull.by > window.innerWidth * 0.35));
  });
  document.addEventListener('touchcancel', () => pullEnd(false));

  /* ---------- One recipe ---------- */
  // How many it is cooked for, remembered per recipe on this phone.
  const servingsOf = (r) => (ui.srv && ui.srv[r.id]) || r.servings;
  function setServings(r, n) {
    ui.srv = Object.assign({}, ui.srv, { [r.id]: Math.min(50, Math.max(1, n)) });
    saveUi();
  }
  // Tap an ingredient once it is out, tap a step to keep your place. For this visit only.
  const ingOut = new Map(); // recipe id -> Set of ingredient indexes that are out
  const stepAt = new Map(); // recipe id -> the step marked
  // Each section ("For the marinade") under its own small heading, in the order written.
  function ingsHtml(r, factor) {
    const out = ingOut.get(r.id) || new Set();
    return L.ingredientGroups(r.ingredients).map((sec) => (sec.group ? `<h3>${esc(sec.group)}</h3>` : '')
      + '<ul class="ings">' + sec.items.map((g) => {
        const k = r.ingredients.indexOf(g);
        const [what, ...how] = g.item.split(','); // "onion, thinly sliced"
        return `<li><button type="button" data-ing="${k}" aria-pressed="${out.has(k)}"><b>${esc(L.amountText(L.scale(g.qty, factor), g.unit))}</b><span>${esc(what)}${how.length ? `<i>,${esc(how.join(','))}</i>` : ''}</span></button></li>`;
      }).join('') + '</ul>').join('');
  }
  function tapIngredient(r, b) {
    const out = ingOut.get(r.id) || new Set();
    const k = Number(b.dataset.ing);
    if (out.has(k)) out.delete(k); else out.add(k);
    ingOut.set(r.id, out);
    for (const x of document.querySelectorAll(`[data-ing="${k}"]`)) x.setAttribute('aria-pressed', String(out.has(k)));
  }
  // A step with the amounts it uses and its times in bold.
  const partsHtml = (r, i, factor) => L.stepParts(r, i, factor).map((p) => (p.amt ? `<b class="amt">${esc(p.amt)}</b>` : p.timer ? `<b class="mins">${esc(p.timer)}</b>` : esc(p.text))).join('');
  const partsText = (r, i, factor) => L.stepParts(r, i, factor).map((p) => p.amt || p.timer || p.text).join('');
  const stepperHtml = (n, what, attr) => `<div class="stepper" role="group" aria-label="${what[1]}"><button type="button" class="icon" ${attr}="-1" aria-label="Fewer ${what[1]}">${kitSvg('minus', 24)}</button><output>${plural(n, what[0], what[1])}</output><button type="button" class="icon" ${attr}="1" aria-label="More ${what[1]}">${kitSvg('plus', 24)}</button></div>`;

  function renderRecipeView(r) {
    const n = servingsOf(r);
    const factor = n / r.servings;
    const at = stepAt.has(r.id) ? stepAt.get(r.id) : -1;
    const name = L.shortTitle(r.title);
    const mine = photosOf(r.id);
    const shown = shownPhoto(r.id);
    const by = shown ? shown.credit : P.PHOTOS[r.id];
    const going = begun() && cooking.id === r.id;
    const time = timeText(r);
    const sub = subText(r, r.veg ? 'vegetarian' : '');
    const html = `<div class="top-bar"><button type="button" class="round" data-back aria-label="Back">${kitSvg('chev-left', 24)}</button><span class="top-acts"><button type="button" class="round" data-photo aria-label="Add a photo of this dish">${CAMERA}</button><button type="button" class="round" data-edit aria-label="Edit recipe">${kitSvg('edit', 22)}</button></span></div>`
      + `<header class="top"><span class="big">${plateHtml(r)}</span><h1>${esc(name)}</h1>${sub ? `<p class="when">${esc(sub)}</p>` : ''}`
      + `<div class="facts"><span class="time">${time ? kitSvg('clock', 22) + esc(time) : ''}</span>${stepperHtml(n, ['serving', 'servings'], 'data-rsrv')}</div></header>`
      + '<div class="two">'
      + (r.ingredients.length ? `<section class="part"><h2 class="sr">Ingredients</h2>${n === r.servings ? '' : `<p class="scaled">Written for ${r.servings}. <button type="button" class="link" data-rback>Back to ${r.servings}</button></p>`}${ingsHtml(r, factor)}</section>` : '')
      // A step is pressed like a button (tap, Enter or Space); the one you are on is the current step.
      + (r.steps.length ? `<section class="part"><h2 class="sr">Steps</h2><ol class="steps">${r.steps.map((s, i) => `<li class="${i === at ? 'at' : i < at ? 'past' : ''}" data-step="${i}" role="button" tabindex="0"${i === at ? ' aria-current="step"' : ''}><span class="n">${i + 1}</span><span>${partsHtml(r, i, factor)}</span></li>`).join('')}</ol></section>` : '')
      + '</div>'
      + (r.notes ? `<section class="part"><div class="part-head"><h2>Notes</h2></div><p class="notes">${esc(r.notes)}</p></section>` : '')
      + (mine.length ? `<section class="part"><div class="part-head"><h2>When you made it</h2></div><ul class="shots">${mine.map((p) => `<li><button type="button" class="shot" data-shot="${p.id}">${shotHtml(p)}<span>${esc(photoDay(p))}</span></button></li>`).join('')}</ul></section>` : '')
      + '<footer class="foot">'
      + (by ? `<p>Photo: <a href="${esc(by.page)}" target="_blank" rel="noreferrer">${esc(by.by)}</a>, ${esc(by.lic)}</p>` : '')
      + (confirmDelete
        ? `<div class="confirm" role="alert"><span>Delete ${esc(name)}?</span><div class="actions"><button type="button" class="btn" data-delyes>Delete</button><button type="button" class="btn btn-line" data-delno>Keep it</button></div></div>`
        : '<button type="button" class="link" data-del>Delete this recipe</button>')
      + '</footer>'
      + (r.steps.length ? `<div class="foot-bar"><button type="button" class="btn" data-cook>${going ? 'Continue' : 'Cook'}</button></div>` : '');
    if ($('recipeView').dataset.drawn === html) return;
    $('recipeView').innerHTML = html;
    $('recipeView').dataset.drawn = html;
  }

  function showRecipe(id) {
    openRecipe = id;
    confirmDelete = false;
    delete $('recipeView').dataset.drawn;
    renderRecipes();
    recipeScreen('view');
  }

  function recipeViewAction(e) {
    const r = recipe(openRecipe);
    if (!r) return;
    const on = (sel) => e.target.closest(sel);
    if (on('[data-back]')) { goBack(); return; }
    const s = on('[data-rsrv]');
    if (s) { setServings(r, servingsOf(r) + Number(s.dataset.rsrv)); renderRecipeView(r); refocus(`[data-rsrv="${s.dataset.rsrv}"]`); return; }
    if (on('[data-rback]')) { setServings(r, r.servings); renderRecipeView(r); refocus('[data-rsrv="1"]'); return; }
    if (on('[data-ing]')) { tapIngredient(r, on('[data-ing]')); return; }
    if (on('[data-step]')) { markStep(r, Number(on('[data-step]').dataset.step), false); return; }
    if (on('[data-cook]')) { openCook(r); return; }
    if (on('[data-edit]')) { openForm(r.id); return; }
    if (on('[data-photo]')) { takePhoto(r.id); return; }
    if (on('[data-shot]')) { openPhoto(on('[data-shot]').dataset.shot); return; }
    if (on('[data-del]')) { confirmDelete = true; renderRecipeView(r); refocus('[data-delno]'); return; }
    if (on('[data-delno]')) { confirmDelete = false; renderRecipeView(r); refocus('[data-del]'); return; }
    if (on('[data-delyes]')) deleteRecipe(r);
  }
  // The page is drawn anew after a tap: the keyboard's place goes back to the same control.
  function refocus(sel) {
    const el = $('recipeView').querySelector(sel);
    if (el) el.focus({ preventScroll: true });
  }

  // Mark a step as the one you are on (again: unmark it). From the keyboard, focus stays on it.
  function markStep(r, i, keys) {
    stepAt.set(r.id, stepAt.get(r.id) === i ? -1 : i);
    renderRecipeView(r);
    if (keys) refocus(`li[data-step="${i}"]`);
  }

  function deleteRecipe(r) {
    // Days it was cooked on keep its name as text.
    const ops = [];
    const prevDays = []; // as they were, for Undo
    for (const d of Object.values(db)) {
      if (d.type === 'day' && d.kind === 'recipe' && d.recipeId === r.id) {
        prevDays.push(d);
        ops.push(upsertOp('day', { id: d.id, kind: 'text', recipeId: null, text: r.title.slice(0, 200), servings: d.servings || null }));
      }
    }
    const mine = allPhotos(r.id);
    for (const p of mine) ops.push(deleteOp('photo', p.id));
    ops.push(deleteOp('recipe', r.id));
    openRecipe = null;
    confirmDelete = false;
    if (cooking && cooking.id === r.id) setCooking(null);
    enqueue(ops);
    recipeScreen(from);
    // Undo puts the recipe and its days back with fresh stamps, which beat the delete on the Worker.
    toast(`Deleted ${L.shortTitle(r.title)}.`, () => {
      sendLater(mine.map((p) => p.id));
      enqueue([upsertOp('recipe', r), ...prevDays.map((d) => upsertOp('day', d)), ...mine.map((p) => upsertOp('photo', p))]);
    });
  }

  /* ---------- Cook: the step you are on is dark and large, the ones around it wait in grey ---------- */
  /* A cook in progress is kept on the phone, so closing it, or iOS closing the app, loses
   * neither the step nor the timers. Steps count from 1 (0 is one kept from an older version).
   * { id, step, ends: [{ key, label, at }], at } */
  const COOK_KEY = 'kitchen.cook';
  let cooking = store.get(COOK_KEY);
  if (!cooking || !Array.isArray(cooking.ends) || !(Date.now() - cooking.at < 8 * 3600e3)) cooking = null;
  const begun = () => !!cooking && (cooking.step > 1 || cooking.ends.length > 0); // only looking at step 1 is not cooking yet
  function setCooking(c) {
    cooking = c;
    if (c) store.set(COOK_KEY, c);
    else { try { localStorage.removeItem(COOK_KEY); } catch (e) { /* blocked */ } }
    paintGoing();
    runTimers();
  }
  const clock = (s) => (s >= 3600 ? Math.floor(s / 3600) + ':' + String(Math.floor(s / 60) % 60).padStart(2, '0') : Math.floor(s / 60)) + ':' + String(s % 60).padStart(2, '0');
  const leftOf = (e) => Math.max(0, Math.ceil((e.at - Date.now()) / 1000));

  // A soft two-note bell, again every few seconds until the timer is tapped away. The tap that
  // starts a timer is also what lets the iPhone play it.
  let audio = null;
  function unlockSound() {
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'playback'; // plays with the ring switch off
      audio = audio || new AudioContext();
      audio.resume();
    } catch (e) { /* no sound here: the timer still says it is done */ }
  }
  function chime() {
    window.dispatchEvent(new Event('kitchen-chime'));
    if (!audio) return;
    audio.resume();
    for (const [hz, wait] of [[659, 0], [880, 0.28]]) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      const t = audio.currentTime + wait;
      o.frequency.value = hz;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      o.connect(g).connect(audio.destination);
      o.start(t);
      o.stop(t + 1.5);
    }
  }
  let timerTick = 0;
  let rangAt = 0;
  function runTimers() {
    clearInterval(timerTick);
    if (!cooking || !cooking.ends.length) return;
    const tick = () => {
      paintClocks();
      paintGoing();
      if (cooking && cooking.ends.some((e) => !leftOf(e)) && Date.now() - rangAt > 3500) { rangAt = Date.now(); chime(); }
    };
    tick();
    timerTick = setInterval(tick, 500);
  }

  // The bar over the tabs while a cook is put aside.
  function paintGoing() {
    const r = cooking && recipe(cooking.id);
    const show = !!r && $('cook').hidden && begun();
    $('going').hidden = !show;
    if (!show) return;
    const soon = cooking.ends.map(leftOf).sort((a, b) => a - b)[0];
    $('goingWhat').textContent = L.shortTitle(r.title);
    $('goingAt').textContent = soon === 0 ? 'Time is up' : soon ? clock(soon) : `Step ${cooking.step} of ${r.steps.length}`;
  }

  // The screen stays awake while it is open (where the browser allows it).
  let wake = null;
  async function keepAwake(on) {
    try {
      if (on && 'wakeLock' in navigator) wake = await navigator.wakeLock.request('screen');
      else if (!on && wake) { await wake.release(); wake = null; }
    } catch (err) { wake = null; }
  }
  let cookOpener = null;
  let cookOut = 0;
  function openCook(r) {
    clearTimeout(cookOut);
    $('cook').classList.remove('closing');
    if (!cooking || cooking.id !== r.id) cooking = { id: r.id, step: 1, ends: [], at: Date.now() };
    cookOpener = document.activeElement;
    Views.view('cook');
    $('cook').hidden = false;
    document.documentElement.classList.add('still');
    setCooking(Object.assign({}, cooking, { at: Date.now() }));
    paintCook();
    $('cook').focus({ preventScroll: true });
    keepAwake(true);
  }
  function closeCook(now) { // now: it is already out of sight
    if ($('cook').hidden || $('cook').classList.contains('closing')) return;
    keepAwake(false);
    document.documentElement.classList.remove('still');
    if (now) { $('cook').hidden = true; paintGoing(); }
    else cookOut = leave($('cook'), () => { $('cook').hidden = true; paintGoing(); });
    const r = openRecipe !== null && recipe(openRecipe);
    if (r) renderRecipeView(r); // Cook, or Continue
    if (cookOpener && document.contains(cookOpener)) cookOpener.focus({ preventScroll: true });
  }
  const stepNow = (r) => Math.max(1, Math.min(cooking.step, r.steps.length));
  function paintCook() {
    const r = cooking && recipe(cooking.id);
    if (!r || !r.steps.length) { closeCook(); return; }
    const factor = servingsOf(r) / r.servings;
    const last = r.steps.length;
    const at = stepNow(r);
    $('cookTitle').textContent = `Step ${at} of ${last}`;
    $('cookIngs').hidden = !r.ingredients.length;
    $('cookPrev').disabled = at === 1;
    $('cookNext').textContent = at === last ? 'Done, eat' : 'Next step';
    // The one before, this one with its timers, and the next three. Tap one to go there.
    let html = '';
    for (let i = Math.max(1, at - 1); i <= Math.min(last, at + 3); i++) {
      html += i === at ? `<p class="now-step" aria-current="step">${partsHtml(r, i - 1, factor)}</p><div id="cookStarts" class="starts"></div>`
        : `<button type="button" class="${i < at ? 'was' : 'soon'}" data-goto="${i}"><span>${partsHtml(r, i - 1, factor)}</span></button>`;
    }
    $('cookText').innerHTML = html;
    $('cookLive').textContent = partsText(r, at - 1, factor);
    $('cookNow').scrollTop = 0;
    drawnClocks = null; // draw and fit again, also when there are no timers
    paintClocks();
  }
  // As large as fits: the step you are on and its timers are never cut off, also on a small phone.
  // When there is little room the step before goes first.
  const STEP_SIZES = ['', 'mid', 'mid alone', 'long alone', 'tight alone'];
  const FADE = 40; // the grey at the foot, where the next steps fade out
  function fitStep() {
    const box = $('cookNow');
    for (const size of STEP_SIZES) {
      $('cookText').className = 'cook-text ' + size;
      const starts = $('cookStarts');
      const el = starts && starts.childElementCount ? starts : document.querySelector('.now-step');
      if (!el || el.getBoundingClientRect().bottom <= box.getBoundingClientRect().bottom - FADE) return;
    }
  }
  window.addEventListener('resize', () => { if (!$('cook').hidden) fitStep(); });
  // The times this step names, each a timer to start; the ones running stay in sight on every step.
  let drawnClocks = null;
  function paintClocks() {
    if (!cooking || $('cook').hidden) return;
    const r = recipe(cooking.id);
    if (!r || !$('cookStarts')) return;
    const at = stepNow(r);
    const factor = servingsOf(r) / r.servings;
    const starts = L.stepParts(r, at - 1, 1).map((p, j) => ({ key: at + ':' + j, label: p.timer, secs: p.secs })).filter((t) => t.label && !cooking.ends.some((e) => e.key === t.key))
      .map((t) => `<button type="button" class="start" data-start="${t.key}" data-secs="${t.secs}" data-label="${esc(t.label)}">${kitSvg('play', 24)}Start ${esc(t.label)}</button>`).join('');
    // A running one shows its step and leads back to it. Once it rings, anywhere on it stops it.
    const running = cooking.ends.map((e) => {
      const step = parseInt(e.key, 10);
      const left = leftOf(e);
      return `<div class="clock${left ? '' : ' up'}"><button type="button" class="clock-go" ${left ? `data-goto="${step}"` : `data-stop="${e.key}"`}><b>${left ? clock(left) : 'Time is up'}</b><span><i>Step ${step}. </i>${esc(r.steps[step - 1] ? partsText(r, step - 1, factor) : e.label)}</span></button><button type="button" class="icon" data-stop="${e.key}" aria-label="Stop the timer of step ${step}">${kitSvg('close', 24)}</button></div>`;
    }).join('');
    if (starts + running === drawnClocks) return;
    const rows = $('cookClocks').childElementCount;
    const first = drawnClocks === null;
    drawnClocks = starts + running;
    if ($('cookStarts').innerHTML !== starts) $('cookStarts').innerHTML = starts;
    $('cookClocks').innerHTML = running;
    if (first || $('cookClocks').childElementCount !== rows) fitStep();
  }
  // A drop of water or a double tap must not skip a step: a second tap right after is ignored.
  let steppedAt = 0;
  function tapStep(by) {
    if (Date.now() - steppedAt < 500) return;
    steppedAt = Date.now();
    cookStep(by);
  }
  function cookStep(by) {
    const r = cooking && recipe(cooking.id);
    if (!r) { closeCook(); return; }
    if (by > 0 && cooking.step >= r.steps.length) { doneCooking(r); return; }
    setCooking(Object.assign({}, cooking, { step: Math.max(1, Math.min(r.steps.length, stepNow(r) + by)), at: Date.now() }));
    paintCook();
  }
  /* Done: tonight's dinner is noted, so Most cooked stays right without planning anything.
   * It is the same day record a planned dinner was; another dinner already there is left alone. */
  function doneCooking(r) {
    const day = L.mealId(L.dayIdOf(today()), WHO, 'dinner');
    const was = dayRec(day);
    const cook = cooking; // Undo brings back the step and its timers too
    setCooking(null);
    closeCook();
    if (was && was.recipeId !== r.id) { toast('Done.', () => { setCooking(cook); openCook(r); }, r.id); return; }
    const tickId = day.slice(0, day.indexOf(':')) + '|c:' + day.slice(day.indexOf(':') + 1);
    const ops = [upsertOp('tick', { id: tickId, on: true })];
    if (!was) ops.push(upsertOp('day', { id: day, kind: 'recipe', recipeId: r.id, text: '', servings: servingsOf(r) }));
    enqueue(ops);
    // The third thing it offers is a photo, while the plate is still full.
    toast('Cooked.', () => { enqueue([deleteOp('tick', tickId), ...(was ? [] : [deleteOp('day', day)])]); setCooking(cook); openCook(r); }, r.id);
  }

  /* ---------- Photos of what he made ---------- */
  /* A record per photo ({ id, recipeId, day, shown }) goes through the queue like everything else;
   * the dish shows the one with the newest shown, or its book photo when all are 0. The picture is a
   * JPEG of its own on the Worker, sent once its record is there, and kept on this phone in a cache,
   * so it shows at once, offline too, and waits here until it is sent. */
  const PIX = 'kitchen_mine';
  const PIX_SIDE = 1400; // px, the long side: sharp on the plate, about 300 kB
  const pixKey = (id) => new URL('mine/' + id, location.href.split(/[?#]/)[0]).href;
  const pix = new Map(); // id -> { url } once it is here, { url: '', off } while on its way or when it did not come
  const toSend = new Set(Array.isArray(store.get('kitchen.photos')) ? store.get('kitchen.photos') : []);
  const keepToSend = () => store.set('kitchen.photos', [...toSend]);
  function sendLater(ids) { for (const id of ids) toSend.add(id); keepToSend(); }

  const photoRec = (id) => db[keyOf('photo', id)];
  // With a credit it is not his: a free photo Claude found for a recipe it added. It stands where the
  // book photo would, so his own go before it and it is not under When you made it.
  const allPhotos = (rid) => Object.values(db).filter((p) => p.type === 'photo' && p.recipeId === rid);
  const newest = (list) => list.filter((p) => p.shown > 0).sort((a, b) => b.shown - a.shown)[0];
  const photosOf = (rid) => allPhotos(rid).filter((p) => !p.credit)
    .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : (a.id < b.id ? 1 : -1)));
  const shownPhoto = (rid) => newest(photosOf(rid)) || newest(allPhotos(rid));
  const hasPicture = (r) => !!P.wideOf(r.id) || !!shownPhoto(r.id);
  const photoDay = (p) => {
    const d = new Date(p.day + 'T12:00:00');
    return d.toLocaleDateString('en-GB', Object.assign({ day: 'numeric', month: 'short' }, p.day.slice(0, 4) === today().slice(0, 4) ? {} : { year: 'numeric' }));
  };

  async function cachedPix(id) {
    try { const hit = await (await caches.open(PIX)).match(pixKey(id)); return hit ? await hit.blob() : null; } catch (e) { return null; }
  }
  async function cachePix(id, blob) {
    try { await (await caches.open(PIX)).put(pixKey(id), new Response(blob, { headers: { 'Content-Type': 'image/jpeg' } })); return true; } catch (e) { return false; }
  }
  // Its url; '' while it is on its way; null when it could not be had (it is tried again later).
  function pixUrl(id) {
    const p = pix.get(id);
    if (p) return p.off ? null : p.url;
    pix.set(id, { url: '' });
    (async () => {
      let blob = await cachedPix(id);
      if (!blob && navigator.onLine) {
        const r = await fetch(API + '/api/kitchen/' + code + '/photo/' + id).catch(() => null);
        if (r && r.ok) { blob = await r.blob().catch(() => null); if (blob) await cachePix(id, blob); }
      }
      pix.set(id, blob ? { url: URL.createObjectURL(blob), blob } : { url: '', off: Date.now() });
      renderRecipes();
      if (sheet && sheet.kind === 'photo' && sheet.id === id) drawPhoto();
    })();
    return '';
  }
  P.own.of = (r) => { const p = shownPhoto(r.id); return p ? pixUrl(p.id) : null; };
  const shotHtml = (p) => { const src = pixUrl(p.id); return `<span class="wide">${src ? `<img src="${src}" alt="" decoding="async" draggable="false">` : ''}</span>`; };

  // The pictures whose record the Worker has; tried again with every sync until they are there.
  let sending = false;
  async function sendPhotos() {
    // Ones that did not come (sent by the other phone a moment ago, or no signal): asked again, once a minute.
    const again = [...pix].filter(([id, p]) => p.off && Date.now() - p.off > 60000 && photoRec(id));
    for (const [id] of again) pix.delete(id);
    if (again.length) renderRecipes();
    if (sending || !toSend.size || !navigator.onLine) return;
    sending = true;
    try {
      for (const id of [...toSend]) {
        if (st.queue.length) break; // records first
        if (!photoRec(id)) { toSend.delete(id); continue; }
        const blob = (pix.get(id) || {}).blob || await cachedPix(id);
        if (!blob) { toSend.delete(id); continue; }
        const { r } = await ask(API + '/api/kitchen/' + code + '/photo/' + id, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: await blob.arrayBuffer() }, 60000);
        if (r.ok || r.status === 413 || r.status === 400) toSend.delete(id);
        else break;
      }
    } catch (e) { /* no network: the next sync tries again */ } finally {
      sending = false;
      keepToSend();
    }
  }
  // Pictures of photos deleted for good leave this phone too, a while after the start.
  setTimeout(async () => {
    if (notYet() || st.queue.length) return;
    try {
      const c = await caches.open(PIX);
      for (const k of await c.keys()) { const id = k.url.split('/').pop(); if (!photoRec(id) && !toSend.has(id)) await c.delete(k); }
    } catch (e) { /* no caches here */ }
  }, 20000);

  // Smaller, and drawn anew: what the camera wrote beside it (where it was taken) does not come along.
  async function shrink(file) {
    const src = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = src;
      await img.decode();
      const k = Math.min(1, PIX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, c.width, c.height);
      for (const q of [0.82, 0.6, 0.4]) {
        const b = await new Promise((done) => c.toBlob(done, 'image/jpeg', q));
        if (b && b.size < 1400000) return b;
      }
      return null;
    } catch (e) { return null; } finally { URL.revokeObjectURL(src); }
  }

  let photoFor = null; // the recipe the camera is open for
  function takePhoto(rid) {
    photoFor = rid;
    $('photoIn').value = '';
    $('photoIn').click();
  }
  async function addPhoto(file) {
    const rid = photoFor;
    if (!file || !recipe(rid)) { photoFor = null; return; }
    const blob = await shrink(file);
    if (!blob) { photoFor = null; toast('That picture could not be read.'); return; }
    const id = newId();
    const kept = await cachePix(id, blob);
    pix.set(id, { url: URL.createObjectURL(blob), blob });
    sendLater([id]);
    photoFor = null;
    Views.view('photo:add');
    enqueue([upsertOp('photo', { id, recipeId: rid, day: today(), shown: Date.now() })]);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if (openRecipe === rid) window.scrollTo({ top: 0 });
    toast(kept || navigator.onLine ? 'Photo saved.' : 'Keep the app open until you are online: the photo waits here.', () => enqueue([deleteOp('photo', id)]));
  }

  // One photo, large: show it on the dish or not, or delete it.
  function photoSheetHtml(p) {
    const src = pixUrl(p.id);
    const on = (shownPhoto(p.recipeId) || {}).id === p.id;
    return sheetHead(photoDay(p))
      + (src ? `<img class="shot-big" src="${src}" alt="${esc(L.shortTitle((recipe(p.recipeId) || { title: '' }).title))}, ${esc(photoDay(p))}">` : `<p class="none">${src === '' ? 'One moment.' : 'This photo is not on this phone yet.'}</p>`)
      + `<div class="actions"><button type="button" class="btn btn-soft grow" ${on ? 'data-pbook' : 'data-pshow'}>${on ? 'Use the old picture' : 'Show it on the dish'}</button><button type="button" class="btn btn-soft" data-pdel>Delete</button></div>`;
  }
  const drawPhoto = () => { const p = photoRec(sheet.id); if (p) $('sheetBody').innerHTML = photoSheetHtml(p); else closeSheet(); };
  function openPhoto(id) {
    const p = photoRec(id);
    if (p) openSheet({ kind: 'photo', id }, photoSheetHtml(p));
  }
  function photoSheetAction(e) {
    const on = (sel) => e.target.closest(sel);
    const p = photoRec(sheet.id);
    if (!p) return;
    if (on('[data-pshow]')) enqueue([upsertOp('photo', Object.assign({}, p, { shown: Date.now() }))]);
    else if (on('[data-pbook]')) enqueue(photosOf(p.recipeId).filter((x) => x.shown).map((x) => upsertOp('photo', Object.assign({}, x, { shown: 0 }))));
    else if (on('[data-pdel]')) {
      enqueue([deleteOp('photo', p.id)]);
      toast('Photo deleted.', () => { sendLater([p.id]); enqueue([upsertOp('photo', p)]); });
    } else return;
    closeSheet();
    window.scrollTo({ top: 0 });
  }

  /* ---------- Recipe form ---------- */
  function ingRow(g) {
    const row = document.createElement('div');
    row.className = 'ing'; // the aisle is still kept with an ingredient, guessed, not asked
    const n = $('fIngredients').querySelectorAll('.ing').length + 1;
    row.innerHTML = `<input class="i-qty" inputmode="decimal" placeholder="2" aria-label="Amount, row ${n}">`
      + `<input class="i-unit" list="units" placeholder="g" maxlength="20" aria-label="Unit, row ${n}" autocapitalize="off">`
      + `<input class="i-item" placeholder="Item" maxlength="120" aria-label="Item, row ${n}">`
      + `<button type="button" class="ing-del" aria-label="Remove row ${n}"><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-close"/></svg></button>`
      + `<select class="i-aisle" hidden>${L.AISLES.map(([k, name]) => `<option value="${k}">${esc(name)}</option>`).join('')}</select>`;
    row.querySelector('.i-qty').value = g && g.qty != null ? String(Math.round(g.qty * 1000) / 1000) : '';
    row.querySelector('.i-unit').value = (g && g.unit) || '';
    row.querySelector('.i-item').value = (g && g.item) || '';
    row.querySelector('.i-aisle').value = (g && g.aisle) || 'other';
    if (g && g.item) row.dataset.manual = '1';
    $('fIngredients').appendChild(row);
    return row;
  }

  // A section heading in the form: the ingredient rows below it, up to the next heading, are
  // saved with its name as their group. An empty name ends the section above it.
  function secRow(name) {
    const row = document.createElement('div');
    row.className = 'ing-sec';
    row.innerHTML = '<input class="s-name" placeholder="For the marinade" maxlength="60" aria-label="Section name">'
      + '<button type="button" class="ing-del" aria-label="Remove this section heading"><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-close"/></svg></button>';
    row.querySelector('.s-name').value = name || '';
    $('fIngredients').appendChild(row);
    return row;
  }

  let formWas = ''; // the form as it opened (formSnap), to tell an edited Cancel from a plain one
  // refusedOp: a recipe the Worker refused, opened again with everything that was typed.
  function openForm(id, refusedOp) {
    editing = id || null;
    draft = refusedOp || null;
    const list = (v) => (Array.isArray(v) ? v : []);
    const r = draft ? Object.assign({ title: '', servings: 2, time: '', veg: false, notes: '' }, draft.item, { ingredients: list(draft.item.ingredients), steps: list(draft.item.steps) })
      : id ? recipe(id) : null;
    $('formTitle').textContent = draft ? 'Not saved yet' : r ? 'Edit recipe' : 'New recipe';
    $('fTitle').value = r ? r.title : '';
    $('fServings').value = r ? r.servings : 2;
    $('fTime').value = r ? r.time : '';
    $('fVeg').checked = r ? !!r.veg : false;
    $('fSteps').value = r ? r.steps.join('\n') : '';
    $('fNotes').value = r ? r.notes : '';
    $('formError').hidden = true;
    $('fIngredients').innerHTML = '';
    const ings = r && r.ingredients.length ? r.ingredients : [null, null, null];
    let group = '';
    for (const g of ings) {
      const name = (g && g.group) || '';
      if (name !== group) { secRow(name); group = name; }
      ingRow(g);
    }
    recipeScreen('form');
    if (draft) formError(refusedWhy(draft));
    if (!r) $('fTitle').focus({ preventScroll: true });
    formWas = JSON.stringify(formSnap());
  }

  function closeForm() {
    const back = editing;
    editing = undefined;
    draft = null; // still in the list behind the pill
    if (back && recipe(back)) { openRecipe = back; confirmDelete = false; renderRecipes(); recipeScreen('view'); }
    else { openRecipe = null; recipeScreen(from); }
  }

  // Everything in the form as typed, row by row, so a Cancel can be undone.
  function formSnap() {
    const rows = [...$('fIngredients').children].map((row) => (row.classList.contains('ing-sec')
      ? { sec: row.querySelector('.s-name').value }
      : { qty: row.querySelector('.i-qty').value, unit: row.querySelector('.i-unit').value, item: row.querySelector('.i-item').value,
        aisle: row.querySelector('.i-aisle').value, manual: !!row.dataset.manual }));
    return { title: $('fTitle').value, servings: $('fServings').value, time: $('fTime').value, veg: $('fVeg').checked,
      steps: $('fSteps').value, notes: $('fNotes').value, rows };
  }
  function fillForm(s) {
    $('fTitle').value = s.title;
    $('fServings').value = s.servings;
    $('fTime').value = s.time;
    $('fVeg').checked = s.veg;
    $('fSteps').value = s.steps;
    $('fNotes').value = s.notes;
    $('fIngredients').innerHTML = '';
    for (const x of s.rows) {
      if ('sec' in x) { secRow(x.sec); continue; }
      const row = ingRow(null);
      row.querySelector('.i-qty').value = x.qty;
      row.querySelector('.i-unit').value = x.unit;
      row.querySelector('.i-item').value = x.item;
      row.querySelector('.i-aisle').value = x.aisle;
      if (x.manual) row.dataset.manual = '1';
    }
  }

  // Cancel: an edited form goes with an Undo that opens it again as it was left.
  function cancelForm() {
    const snap = formSnap();
    const changed = JSON.stringify(snap) !== formWas;
    const id = editing;
    const was = draft;
    closeForm();
    if (changed) toast('Discarded.', () => { openForm(id, was); fillForm(snap); });
  }

  function formError(msg, focusEl) {
    $('formError').textContent = msg;
    $('formError').hidden = false;
    if (focusEl) focusEl.focus();
  }

  function saveForm(e) {
    e.preventDefault();
    // "seco de pollo" is saved as "Seco de Pollo", as the Worker stores it.
    const typed = L.cleanLine($('fTitle').value, 200);
    const cased = L.titleCase(typed);
    const title = cased.length > 200 ? typed : cased;
    if (!title) return formError('Give it a title.', $('fTitle'));
    const servings = Number($('fServings').value);
    if (!Number.isInteger(servings) || servings < 1 || servings > 50) return formError('Servings is a whole number from 1 to 50.', $('fServings'));
    const ingredients = [];
    // Rows in order: a heading sets the section for the ingredient rows below it.
    let group = '';
    let i = -1;
    for (const row of $('fIngredients').children) {
      if (row.classList.contains('ing-sec')) {
        const name = L.cleanLine(row.querySelector('.s-name').value, 60);
        group = name.charAt(0).toUpperCase() + name.slice(1); // "for the marinade" reads "For the marinade"
        continue;
      }
      i++;
      const qtyEl = row.querySelector('.i-qty');
      const item = L.cleanLine(row.querySelector('.i-item').value, 120);
      const rawQty = qtyEl.value;
      const unit = L.cleanLine(row.querySelector('.i-unit').value, 20);
      if (!item && !rawQty.trim() && !unit) continue;
      if (!item) return formError(`Row ${i + 1} needs an item.`, row.querySelector('.i-item'));
      const qty = L.parseQty(rawQty);
      if (Number.isNaN(qty) || (qty !== null && qty > 100000)) return formError(`The amount on row ${i + 1} is not a number. Try 2, 1.5 or 1/2.`, qtyEl);
      const g = { qty: qty === null ? null : Math.round(qty * 1000) / 1000, unit, item, aisle: row.querySelector('.i-aisle').value };
      // 0.0004 rounds to 0, which the Worker refuses.
      if (!L.qtyOk(g.qty)) return formError(`The amount on row ${i + 1} must be from 0.001 to 100000.`, qtyEl);
      if (group) g.group = group;
      ingredients.push(g);
    }
    if (ingredients.length > 80) return formError('At most 80 ingredients.');
    const steps = $('fSteps').value.split(/\r?\n/).map((s) => L.cleanLine(s, 1000)).filter(Boolean);
    if (steps.length > 40) return formError('At most 40 steps. Join a few lines together.', $('fSteps'));
    const notes = $('fNotes').value.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);
    const id = editing || newId();
    const item = { id, title, servings, time: L.cleanLine($('fTime').value, 40), veg: $('fVeg').checked, ingredients, steps, notes };
    // Anything else the Worker would refuse stops here, with the form still open.
    const why = L.recipeProblem(item);
    if (why) return formError(why);
    put('recipe', item);
    if (draft) { const was = draft; draft = null; forget(was); } // saved again from its form
    editing = undefined;
    showRecipe(id);
    toast('Saved.');
  }

  /* ---------- Dough ---------- */
  let tweakOpen = null;

  function setDough(patch) {
    put('dough', Object.assign(dough(), patch));
  }

  function renderDough() {
    const s = dough();
    const d = L.doughCalc(s);
    const t = today();
    const plan = L.pizzaPlan(s.night, s.gf, t);
    $('nTitle').textContent = plan.title;
    $('nBody').textContent = plan.body;
    $('dCount').textContent = plural(s.count, 'pizza', 'pizzas');
    $('dSize').textContent = s.size + ' inch';
    $('dNights').innerHTML = Array.from({ length: 10 }, (_, i) => L.addDays(t, i))
      .map((x) => `<button type="button" class="night" data-night="${x}" aria-pressed="${s.night === x}" aria-label="${L.longDate(x)}"><span>${L.dayName(x).slice(0, 3)}</span><b>${+x.slice(8)}</b></button>`).join('');
    for (const b of document.querySelectorAll('[data-thick]')) b.setAttribute('aria-checked', String(b.dataset.thick === s.thickness));
    $('dGf').checked = !!s.gf;
    // Grams, with the baker's percentage beside it: tap that to change it.
    $('dRows').innerHTML = d.rows.map((r) => {
      if (r.key === 'flour') return `<li><span>${esc(r.label)}</span><span class="pct">100%</span><b>${L.grams(r.grams)} g</b></li>`;
      const tweaked = Math.abs(r.pct - r.base) > 1e-9;
      let html = `<li><span>${esc(r.label)}</span><button type="button" class="pct${tweaked ? ' tweaked' : ''}" data-tweak="${r.key}" aria-expanded="${tweakOpen === r.key}" aria-label="${esc(r.label)}: ${L.pctText(r.pct)}. Change">${L.pctText(r.pct)}</button><b>${L.grams(r.grams)} g</b></li>`;
      if (tweakOpen === r.key) {
        html += `<li class="tweak"><div class="stepper"><button type="button" class="icon" data-tw="-1" aria-label="Less">${kitSvg('minus', 24)}</button><output>${L.pctText(r.pct)}</output><button type="button" class="icon" data-tw="1" aria-label="More">${kitSvg('plus', 24)}</button></div>`
          + (tweaked ? `<button type="button" class="link" data-twreset>Back to ${L.pctText(r.base)}</button>` : '') + '</li>';
      }
      return html;
    }).join('');
    $('dBalls').textContent = `Make ${plural(s.count, 'ball', 'balls')} of ${L.ballGrams(d.ball)} g`;
    $('dSteps').innerHTML = (s.gf ? L.STEPS_GF : L.STEPS_NY).map((x, i) => `<li><span class="n">${i + 1}</span><span>${esc(x)}</span></li>`).join('');
    $('bakeNote').textContent = L.bakeNote(s.thickness).replace(/^./, (x) => x.toUpperCase());
  }

  function doughAction(e) {
    const step = e.target.closest('[data-step]');
    const s = dough();
    if (step) {
      const k = step.dataset.step;
      const lim = k === 'size' ? [8, 20] : [1, 12];
      const v = Math.min(lim[1], Math.max(lim[0], s[k] + Number(step.dataset.by)));
      if (v !== s[k]) setDough({ [k]: v });
      return;
    }
    const th = e.target.closest('[data-thick]');
    if (th) { if (th.dataset.thick !== s.thickness) setDough({ thickness: th.dataset.thick }); return; }
    const tw = e.target.closest('[data-tweak]');
    if (tw) { tweakOpen = tweakOpen === tw.dataset.tweak ? null : tw.dataset.tweak; renderDough(); return; }
    const by = e.target.closest('[data-tw]');
    if (by && tweakOpen) {
      const k = tweakOpen;
      const row = L.doughCalc(s).rows.find((r) => r.key === k);
      const [lo, hi] = L.TWEAK_RANGE[k];
      const v = Math.round(Math.min(hi, Math.max(lo, row.pct + Number(by.dataset.tw) * L.TWEAK_STEP[k])) * 100) / 100;
      const tweaks = Object.assign({}, s.tweaks);
      if (Math.abs(v - row.base) < 1e-9) delete tweaks[k]; else tweaks[k] = v;
      setDough({ tweaks });
      return;
    }
    const night = e.target.closest('[data-night]');
    if (night) { setDough({ night: night.dataset.night }); return; }
    if (e.target.closest('[data-twreset]') && tweakOpen) {
      const tweaks = Object.assign({}, s.tweaks);
      delete tweaks[tweakOpen];
      setDough({ tweaks });
    }
  }

  /* ---------- Toast ---------- */
  let toastTimer = 0;
  let undoFn = null;
  let toastOut = 0;
  let toastDish = null; // the recipe it offers a photo of
  function toast(text, undo, dish) {
    $('toastText').textContent = text;
    undoFn = undo || null;
    toastDish = dish || null;
    $('toastUndo').hidden = !undo;
    $('toastPhoto').hidden = !dish;
    clearTimeout(toastOut);
    $('toast').classList.remove('closing');
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, dish ? 12000 : undo ? TOAST_MS + 1500 : TOAST_MS); // a photo: time to pick the phone up
  }
  function hideToast() {
    undoFn = null;
    if ($('toast').hidden) return;
    toastOut = leave($('toast'), () => { $('toast').hidden = true; });
  }

  /* ---------- Render all ---------- */
  function renderAll() {
    renderTabs();
    renderRecipes();
    renderDough();
    paintGoing();
  }

  /* ---------- Sync ---------- */
  let flushTimer = 0;
  let inflight = false;
  let polling = false;
  let net = 'idle';
  let trouble = false;
  let pollFails = 0; // polls that failed, in a row
  let batchCap = MAX_BATCH; // ops in the next batch: halved while the Worker refuses a whole batch

  // One request with its answer read, given up after NET_MS: without a limit a request that
  // never gets its answer leaves inflight or polling set, and nothing is sent or fetched again.
  async function ask(url, init, ms = NET_MS) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), ms);
    try {
      const r = await fetch(url, Object.assign({ signal: stop.signal }, init));
      // An answer cut off by the limit is no answer; one that is not JSON is read as none.
      const d = await r.json().catch((e) => { if (stop.signal.aborted) throw e; return null; });
      return { r, d };
    } finally {
      clearTimeout(timer);
    }
  }

  // The Worker has answered: from here on the screens show what there is.
  function heard() {
    pollFails = 0;
    if (!notYet()) return false;
    st.seen = true;
    return true;
  }

  function scheduleFlush(ms = DEBOUNCE) {
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, ms);
    if (!navigator.onLine) setNet('offline');
  }

  const refused = (status, body) => status === 404 || (status === 400 && body && body.error === 'bad code');

  function nextBatch(limit) {
    const out = [];
    let size = 20;
    for (const o of st.queue) {
      const n = JSON.stringify(o).length + 1;
      if (out.length && (out.length >= batchCap || size + n > limit)) break;
      out.push(o);
      size += n;
    }
    return out;
  }

  async function flush(keepalive = false) {
    clearTimeout(flushTimer);
    if (inflight || !st.queue.length) return;
    if (!navigator.onLine) { setNet('offline'); return; }
    inflight = true;
    const sent = nextBatch(keepalive ? 60000 : MAX_BODY);
    let again = false;
    try {
      // Sent again after a lost answer, the same batch changes nothing: the Worker keeps what
      // it has on an equal stamp (applyOps), so a batch that did land is a no-op the second time.
      const { r, d } = await ask(API + '/api/kitchen/' + code + '/ops', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ops: sent }),
        keepalive,
      });
      if (refused(r.status, d)) return showNoCode();
      if (r.status === 413 || r.status === 400) { wholeRefusal(sent, r.status, d); return undefined; }
      if (!r.ok || !d) throw new Error('status ' + r.status);
      heard();
      batchCap = Math.min(MAX_BATCH, batchCap * 2);
      const rejected = Array.isArray(d.rejected) ? sent.filter((s, i) => d.rejected.includes(i)) : [];
      st.queue = st.queue.filter((o) => !sent.some((s) => opKey(s) === opKey(o) && s.item.updatedAt === o.item.updatedAt));
      // Refused: sending it again would be refused again, so it leaves the queue, but it is
      // kept, with what was typed, for the list behind the pill. A newer change to the same
      // record that is still waiting takes its place; the page's own title fix is let go.
      const kept = rejected.filter((o) => !o.auto && !st.queue.some((q) => opKey(q) === opKey(o)));
      for (const o of kept) {
        st.refused = st.refused.filter((x) => opKey(x) !== opKey(o));
        st.refused.push(o);
      }
      applyServer(d);
      if (kept.length) {
        drawRefused();
        toast(kept.length === 1 ? `${refusedWhat(kept[0])}: not saved.` : `${kept.length} changes not saved.`);
      }
      if (st.queue.length) again = true;
      else settle();
    } catch (e) {
      setNet(navigator.onLine ? 'error' : 'offline');
    } finally {
      inflight = false;
    }
    if (again) flush();
  }

  /* The Worker's answers for a whole batch, with nothing of it stored: 413 "too large" (the
   * body), 413 "kitchen full" (the rows), and a 400 for a batch it will not read ("too many
   * ops"). The same batch would get the same answer for ever, so it is not tried again as it
   * is: it is halved until the op that cannot go is alone. That one leaves the queue for the
   * refused list with its reason, like an op refused on its own, and the rest go on. */
  function wholeRefusal(sent, status, d) {
    const why = status === 413 ? (d && d.error === 'kitchen full' ? 'full' : 'big') : '';
    if (sent.length > 1) {
      batchCap = Math.ceil(sent.length / 2);
      // A delete makes room, so those go first. (One op per record: the order is free.)
      if (why === 'full') st.queue = st.queue.filter((o) => o.op === 'delete').concat(st.queue.filter((o) => o.op !== 'delete'));
    } else {
      batchCap = 1;
      const o = sent[0];
      st.queue = st.queue.filter((q) => !(opKey(q) === opKey(o) && q.item.updatedAt === o.item.updatedAt));
      // As for an op refused on its own: a newer change to the same record that is waiting
      // takes its place, and the page's own title fix is let go.
      const keep = !o.auto && !st.queue.some((q) => opKey(q) === opKey(o));
      if (keep) {
        st.refused = st.refused.filter((x) => opKey(x) !== opKey(o));
        st.refused.push(why ? Object.assign({}, o, { why }) : o);
      }
      computeView();
      renderAll();
      if (keep) {
        drawRefused();
        toast(`${refusedWhat(o)}: not saved.`);
      }
    }
    save();
    if (st.queue.length) scheduleFlush(0);
    else settle();
  }

  // Take the server's copy, unless it is older than the one we have (a late answer).
  function applyServer(d) {
    if (d && Array.isArray(d.items) && !(typeof d.rev === 'number' && d.rev < st.rev)) {
      const m = {};
      for (const i of d.items) m[keyOf(i.type, i.id)] = i;
      st.server = m;
      st.rev = d.rev || 0;
      if (Array.isArray(d.away)) st.away = d.away.filter((x) => typeof x === 'string');
    }
    save();
    computeView();
    // Either one queues its fixes and draws the screen; with nothing to fix, draw it here.
    // When old days were split, the titles wait for the next answer, so it is drawn once.
    if (!splitOldDays() && !fixTitles()) renderAll();
  }

  // A day was once one shared dinner ('<week>:<day>'). Move it into the plan, unless a newer
  // dinner is there already, and remove the old record.
  // A phone still on the old page may write one more; the next sync splits that too.
  function splitOldDays() {
    const ops = [];
    for (const r of Object.values(db)) {
      if (r.type !== 'day' || !L.isOldDayId(r.id)) continue;
      for (const p of L.PEOPLE) {
        const id = L.mealId(r.id, p, 'dinner');
        const mine = dayRec(id);
        if (!mine || (mine.updatedAt || 0) < (r.updatedAt || 0)) {
          ops.push(upsertOp('day', { id, kind: r.kind, recipeId: r.recipeId || null, text: r.text || '', servings: r.servings || null }));
        }
      }
      ops.push(deleteOp('day', r.id));
    }
    if (ops.length) enqueue(ops);
    return ops.length > 0;
  }

  // Titles have capitals on the words that need them ("Seco de Pollo"). A recipe saved before
  // that, or by a phone still on the old page, gets its title fixed here, only from the server's
  // copy and never over a change still waiting to be sent. The fix is stamped just after the
  // server's version, so an edit made meanwhile on the other phone still wins. Each recipe is
  // fixed at most once per visit, so a Worker that stores a title another way can never loop.
  const fixedTitles = new Set();
  function fixTitles() {
    const ops = [];
    const waiting = new Set(st.queue.map(opKey));
    for (const r of Object.values(st.server)) {
      if (r.type !== 'recipe' || fixedTitles.has(r.id) || waiting.has(keyOf('recipe', r.id))) continue;
      const title = L.titleCase(r.title);
      if (!title || title === r.title || title.length > 200) continue;
      fixedTitles.add(r.id);
      // auto: the page's own fix, nothing anyone typed. If the Worker refuses it, it is not listed.
      ops.push({ op: 'upsert', type: 'recipe', auto: true, item: Object.assign({}, r, { title, type: 'recipe', updatedAt: (r.updatedAt || 0) + 1 }) });
    }
    if (ops.length) enqueue(ops);
    return ops.length > 0;
  }

  async function poll() {
    if (document.hidden || polling) return;
    if (st.queue.length && !inflight) flush();
    polling = true;
    try {
      const { r, d } = await ask(API + '/api/kitchen/' + code + '?since=' + st.rev, { cache: 'no-store' });
      if (refused(r.status, d)) return showNoCode();
      if (!r.ok || !d) throw new Error('status ' + r.status);
      const first = heard();
      if (!d.unchanged) applyServer(d);
      else if (!fixTitles() && first) { save(); renderAll(); } // the copy here is the server's latest
      if (!st.queue.length) settle();
    } catch (e) {
      pollFails++;
      // One missed poll is a blip, and the next is ten seconds away: the pill speaks when a
      // change is waiting, or when the third in a row has failed.
      if (!navigator.onLine) setNet('offline');
      else if (st.queue.length || pollFails >= 3) setNet('error');
      if (notYet()) renderAll(); // the first open: the screens say it cannot be reached
    } finally {
      polling = false;
    }
  }

  function settle() {
    if (trouble) setNet('synced');
    else setNet('idle');
    sendPhotos();
  }

  let pillTimer = 0;
  function setNet(s) {
    net = s;
    const pill = $('syncPill');
    const no = st.refused.length;
    clearTimeout(pillTimer);
    pill.classList.toggle('bad', s === 'error' || no > 0);
    if (s === 'offline' || s === 'error') trouble = true;
    if (s === 'offline') {
      const n = st.queue.length + [...toSend].filter((id) => photoRec(id) && !st.queue.some((o) => opKey(o) === keyOf('photo', id))).length;
      pill.textContent = no ? `Offline. ${plural(no, 'change', 'changes')} not saved, tap to see` : n ? `Offline, ${plural(n, 'change', 'changes')} waiting` : 'Offline';
      pill.hidden = false;
    } else if (s === 'error') {
      // Only ever a failed send or fetch: the queue is intact, so there is something to try
      // again. With nothing waiting it is the fetching that failed, three times in a row.
      pill.textContent = st.queue.length ? 'Not synced yet. Tap to try again' : "Can't reach the kitchen. Tap to try again";
      pill.hidden = false;
    } else if (no) {
      // Refused by the Worker: nothing to try again. The pill stays and opens the list.
      net = 'idle';
      trouble = false;
      pill.textContent = `${plural(no, 'change', 'changes')} not saved. Tap to see`;
      pill.hidden = false;
    } else if (s === 'synced') {
      trouble = false;
      pill.textContent = 'Synced';
      pill.hidden = false;
      pillTimer = setTimeout(() => { pill.hidden = true; net = 'idle'; }, 1800);
    } else {
      pill.hidden = true;
    }
  }

  /* ---------- Refused by the Worker ---------- */
  let draft = null; // the refused recipe open in the form

  // What a refused op was, in a few words.
  function refusedWhat(o) {
    const it = o.item;
    const was = st.server[opKey(o)] || {};
    const del = o.op === 'delete';
    if (o.type === 'recipe') return (del ? 'Deleting ' : '') + (it.title || was.title || 'a recipe');
    if (o.type === 'extra') return (del ? 'Removing ' : '') + (it.text || was.text || 'a shopping item');
    if (o.type === 'dough') return 'The dough settings';
    if (o.type === 'staple') return 'An Always have item';
    if (o.type === 'photo') return del ? 'Deleting a photo' : 'A photo';
    if (o.type === 'tick') return 'A tick';
    try {
      const meal = String(it.id).split(':')[3] || 'dinner';
      return `${L.dayName(L.dateOfDayId(it.id))}'s ${meal}`;
    } catch (e) { return 'A meal in the week'; }
  }
  // Why: the Worker answers with which ops it refused, not why, so a recipe is checked here
  // against the same rules; anything else gets the plain line.
  // A batch refused as a whole comes with its reason (why, set in wholeRefusal).
  const WHY = { full: 'The kitchen is full. Nothing new can be saved until something is deleted.', big: 'It is too big to save.' };
  const refusedWhy = (o) => WHY[o.why] || (o.type === 'recipe' && o.op === 'upsert' && L.recipeProblem(o.item)) || 'It was not accepted.';
  // A refused recipe goes back into its form; for the rest there is nothing to correct.
  const canReopen = (o) => o.type === 'recipe' && o.op === 'upsert' && typeof o.item.id === 'string';
  const refusedId = (o) => opKey(o) + '@' + o.item.updatedAt;

  function refusedSheetHtml() {
    return sheetHead('Not saved')
      + st.refused.map((o) => `<div class="confirm"><span><b>${esc(refusedWhat(o))}</b><br>${esc(refusedWhy(o))}</span><div class="actions">`
        + (canReopen(o)
          ? `<button type="button" class="btn" data-ropen="${esc(refusedId(o))}">Open it</button><button type="button" class="btn btn-line" data-rdrop="${esc(refusedId(o))}">Discard</button>`
          : `<button type="button" class="btn btn-line" data-rdrop="${esc(refusedId(o))}">OK</button>`)
        + '</div></div>').join('');
  }

  // The list changed: the pill counts it again, and the sheet follows if it is open.
  function drawRefused() {
    setNet(net === 'synced' ? 'idle' : net);
    if (!sheet || sheet.kind !== 'refused') return;
    if (st.refused.length) $('sheetBody').innerHTML = refusedSheetHtml();
    else closeSheet();
  }

  function forget(o) {
    st.refused = st.refused.filter((x) => x !== o);
    save();
    drawRefused();
  }

  function refusedSheetAction(e) {
    const b = e.target.closest('[data-ropen], [data-rdrop]');
    if (!b) return;
    const o = st.refused.find((x) => refusedId(x) === (b.dataset.ropen || b.dataset.rdrop));
    if (!o) return;
    if (b.dataset.ropen) {
      // A recipe being written stays as it is.
      if (editing !== undefined) { toast('Save or cancel the recipe you are writing first.'); return; }
      closeSheet();
      if (ui.tab !== 'recipes') setTab('recipes');
      openForm(o.item.id, o);
      return;
    }
    forget(o);
    // What was typed can come back; a refused tick or delete has nothing to bring back.
    if (canReopen(o)) toast(`Discarded ${refusedWhat(o)}.`, () => { st.refused.push(o); save(); drawRefused(); });
  }

  function showNoCode() {
    $('app').hidden = true;
    $('nocode').hidden = false;
  }

  /* ---------- Events ---------- */
  // WebKit applies :active (the press) on touch only when a touchstart listener is there.
  document.addEventListener('touchstart', () => {}, { passive: true });
  document.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('[data-tab]');
    if (tabBtn) setTab(tabBtn.dataset.tab);
  });
  $('sheet').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) { closeSheet(); return; }
    if (e.target.closest('[data-ing]')) { tapIngredient(recipe(cooking.id), e.target.closest('[data-ing]')); return; }
    if (sheet && sheet.kind === 'refused') refusedSheetAction(e);
    if (sheet && sheet.kind === 'photo') photoSheetAction(e);
  });
  document.addEventListener('keydown', (e) => {
    if (!$('cook').hidden && !sheet) {
      if (e.key === 'Escape') { e.preventDefault(); closeCook(); }
      if (e.key === 'ArrowRight' && !e.repeat) cookStep(1);
      if (e.key === 'ArrowLeft' && !e.repeat) cookStep(-1);
      return;
    }
    if (e.key === 'Escape' && sheet) { e.preventDefault(); closeSheet(); }
  });
  $('cook').addEventListener('click', (e) => {
    const on = (sel) => e.target.closest(sel);
    if (on('[data-cookx]')) { closeCook(); return; }
    if (on('#cookNext')) { tapStep(1); return; }
    if (on('#cookPrev')) { tapStep(-1); return; }
    if (on('#cookIngs')) {
      const r = recipe(cooking.id);
      openSheet({ kind: 'ingredients' }, sheetHead(`Ingredients for ${servingsOf(r)}`) + ingsHtml(r, servingsOf(r) / r.servings));
      return;
    }
    if (on('[data-goto]')) { tapStep(Number(on('[data-goto]').dataset.goto) - cooking.step); return; }
    const go = on('[data-start]');
    if (go) {
      unlockSound();
      const d = go.dataset;
      setCooking(Object.assign({}, cooking, { ends: cooking.ends.concat([{ key: d.start, label: d.label, at: Date.now() + Number(d.secs) * 1000 }]) }));
    }
    const stop = on('[data-stop]');
    if (stop) {
      const was = cooking.ends.find((x) => x.key === stop.dataset.stop);
      setCooking(Object.assign({}, cooking, { ends: cooking.ends.filter((x) => x !== was) }));
      paintClocks();
      // Stopped while it ran: perhaps a slip.
      if (was && leftOf(was)) toast('Timer stopped.', () => { if (cooking) { setCooking(Object.assign({}, cooking, { ends: cooking.ends.concat([was]) })); paintClocks(); } });
    }
  });
  $('goingOpen').addEventListener('click', () => {
    const r = cooking && recipe(cooking.id);
    if (r) openCook(r);
  });
  $('goingStop').addEventListener('click', () => {
    const was = cooking;
    setCooking(null);
    renderRecipes();
    toast('Stopped cooking.', () => { setCooking(was); renderRecipes(); });
  });
  // The lock lapses when the phone locks or the app goes to the background; take it again.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !$('cook').hidden) keepAwake(true); });

  $('findRecipe').addEventListener('input', () => { renderRecipes(); window.scrollTo(0, 0); });
  $('recipesHome').addEventListener('click', (e) => {
    const on = (sel) => e.target.closest(sel);
    if (on('[data-recipe]')) { showRecipe(on('[data-recipe]').dataset.recipe); return; }
    if (on('[data-craving]')) { pickCraving(on('[data-craving]').dataset.craving); return; }
    const max = on('[data-max]');
    if (max) { picks.max = picks.max === Number(max.dataset.max) ? 0 : Number(max.dataset.max); picked(); return; }
    if (on('[data-veg]')) { picks.veg = !picks.veg; picked(); return; }
    if (on('[data-clear]')) { clearPicks(); picked(); return; }
    if (on('[data-all]')) openSearch(false);
  });
  // From the bar the field is ready to type in; "All recipes" is for looking, so no keyboard.
  function openSearch(type) {
    if (ui.tab !== 'recipes') setTab('recipes');
    $('findRecipe').value = '';
    renderRecipes();
    placeOf.search = 0;
    recipeScreen('search');
    if (type) $('findRecipe').focus({ preventScroll: true });
  }
  $('openSearch').addEventListener('click', () => openSearch(true));
  $('closeSearch').addEventListener('click', goBack);
  $('foundList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-recipe]');
    if (b) showRecipe(b.dataset.recipe);
  });
  $('recipeView').addEventListener('click', recipeViewAction);
  // Enter or Space on a step.
  $('recipeView').addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.matches('li[data-step]')) return;
    e.preventDefault();
    const r = recipe(openRecipe);
    if (r) markStep(r, Number(e.target.dataset.step), true);
  });
  $('newRecipe').addEventListener('click', () => { if (ui.tab !== 'recipes') setTab('recipes'); openForm(null); });
  $('cancelForm').addEventListener('click', cancelForm);
  $('recipeForm').addEventListener('submit', saveForm);
  // The empty ingredient rows at the end of the form (a new recipe starts with three).
  function emptyTail() {
    const out = [];
    for (let r = $('fIngredients').lastElementChild; r && r.classList.contains('ing'); r = r.previousElementSibling) {
      if ([...r.querySelectorAll('input')].some((x) => x.value.trim())) break;
      out.unshift(r);
    }
    return out;
  }
  // Both use an empty row at the end before making a new one, so no blank rows pile up.
  $('addIng').addEventListener('click', () => (emptyTail()[0] || ingRow(null)).querySelector('.i-qty').focus());
  $('addSec').addEventListener('click', () => {
    const tail = emptyTail();
    const h = secRow('');
    if (tail.length) $('fIngredients').insertBefore(h, tail[0]);
    else ingRow(null);
    h.querySelector('.s-name').focus();
  });
  $('fIngredients').addEventListener('click', (e) => {
    const del = e.target.closest('.ing-del');
    if (del) del.closest('.ing, .ing-sec').remove();
  });
  $('fIngredients').addEventListener('input', (e) => {
    const row = e.target.closest('.ing');
    if (!row) return;
    if (e.target.classList.contains('i-item') && !row.dataset.manual) row.querySelector('.i-aisle').value = L.guessAisle(e.target.value);
  });
  $('fIngredients').addEventListener('change', (e) => {
    if (e.target.classList.contains('i-aisle')) e.target.closest('.ing').dataset.manual = '1';
  });

  $('v-dough').addEventListener('click', doughAction);
  $('dGf').addEventListener('change', (e) => setDough({ gf: e.target.checked }));
  $('toastPhoto').addEventListener('click', () => { const id = toastDish; hideToast(); if (id && recipe(id)) takePhoto(id); });
  $('photoIn').addEventListener('change', () => addPhoto($('photoIn').files[0]));
  $('photoIn').addEventListener('cancel', () => { photoFor = null; });
  $('toastUndo').addEventListener('click', () => { const f = undoFn; hideToast(); if (f) f(); });
  // Trouble sending: try again. Something refused: show it (trying again would change nothing).
  $('syncPill').addEventListener('click', () => {
    if (st.refused.length && net !== 'error') { openSheet({ kind: 'refused' }, refusedSheetHtml()); return; }
    flush();
    poll();
  });

  /* ---------- Life cycle ---------- */
  let pollTimer = 0;
  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(poll, POLL);
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInterval(pollTimer);
      if (st.queue.length) flush(true); // send before iOS freezes the page
    } else {
      renderAll(); // the day may have changed
      poll();
      startPolling();
    }
  });
  window.addEventListener('online', () => { if (notYet()) renderAll(); flush(); poll(); });
  window.addEventListener('offline', () => { setNet('offline'); if (notYet()) renderAll(); });

  // Links from elsewhere can still carry a week (#week=...): there is no week to open any more.
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  computeView();
  if (!splitOldDays()) renderAll();
  if (!navigator.onLine) setNet('offline');
  else if (st.refused.length) setNet('idle'); // kept from the last visit
  poll();
  if (st.queue.length) scheduleFlush(300);
  startPolling();
  runTimers(); // a cook kept from before

  /* A new version. The service worker serves one version per cache, and a new one waits
   * until a loaded page asks it to take over. The page asks at once, and reloads itself once
   * the new worker is in charge (controllerchange), but only when that cannot lose anything:
   * no recipe being written, read or cooked, no timer running, no sheet open, nothing typed
   * in a field, no Undo on offer. Otherwise it looks again each time the app is put away. */
  const atRest = () => editing === undefined && openRecipe === null && screen === 'home' && !sheet && $('cook').hidden && !undoFn
    && !cooking && photoFor === null
    && !$('findRecipe').value.trim()
    && !(document.activeElement && document.activeElement.matches('input:not([type="checkbox"]), textarea, select'));
  let newVersion = false; // a new worker has taken over; this page still runs the old files
  let reloading = false;
  function reloadIfNew() {
    if (!newVersion || reloading || !atRest()) return;
    // Once a minute at most, whatever happens: a reload must never be able to loop.
    try {
      if (Math.abs(Date.now() - Number(sessionStorage.getItem('kitchen.reloaded') || 0)) < 60000) return;
      sessionStorage.setItem('kitchen.reloaded', String(Date.now()));
    } catch (e) { /* no session storage: the flag below still makes it once per load */ }
    reloading = true;
    location.reload();
  }

  if ('serviceWorker' in navigator && (!isLocal || params.get('sw') === '1')) {
    const sw = navigator.serviceWorker;
    let controller = sw.controller;
    sw.addEventListener('controllerchange', () => {
      const was = controller;
      controller = sw.controller;
      if (!was) return; // the first visit: the worker takes the page it was installed from
      newVersion = true;
      reloadIfNew();
    });
    document.addEventListener('visibilitychange', () => { if (document.hidden) reloadIfNew(); });
    // Only a page under a worker asks: on the first visit there is no older version to replace.
    const takeOver = (w) => { if (w && sw.controller) w.postMessage({ type: 'skip-waiting' }); };
    let checked = Date.now();
    sw.register('sw.js').then((reg) => {
      // A version that is installed and waiting, or one still on its way in.
      const watch = (w) => { if (w) w.addEventListener('statechange', () => { if (w.state === 'installed') takeOver(w); }); };
      takeOver(reg.waiting);
      watch(reg.installing);
      reg.addEventListener('updatefound', () => watch(reg.installing));
      // An app left open is never loaded again, so nothing would look for a new version:
      // look when it comes back into view, ten minutes apart at most.
      document.addEventListener('visibilitychange', () => {
        if (document.hidden || Date.now() - checked < 600000) return;
        checked = Date.now();
        reg.update().catch(() => {});
      });
    }).catch(() => {});
    // The plates are kept apart from the app's own files (see sw.js). Fetching each one once, when
    // there is nothing else to do, has them all ready for a kitchen without signal.
    sw.ready.then(async () => {
      await new Promise((done) => setTimeout(done, 4000));
      for (const id of Object.keys(P.PHOTOS)) {
        if (!navigator.onLine) return;
        for (const src of [P.photoOf(id), P.wideOf(id)]) if (src) await fetch(src).then((r) => r.blob()).catch(() => {});
      }
    });
  }
})();
