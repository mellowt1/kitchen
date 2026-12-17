/* Kitchen. The week's dinners, recipes, one shopping list and the pizza dough.
 * Vanilla, no build step. The maths lives in logic.js.
 *
 * Data flow (the same as the to-do app)
 *   Every record (a recipe, a day, a shopping extra, a tick, the dough settings) lives in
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
  const wide = matchMedia('(min-width: 900px)');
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
  const ui = Object.assign({ tab: 'week', who: 'paul' }, store.get('kitchen.ui') || {});
  delete ui.vegOnly; // the old "Vegetarian only" filter; the list is two groups now
  const saveUi = () => store.set('kitchen.ui', ui);
  // Whose plan the Week shows. Olivia's link carries &p=olivia, so her phone opens on hers.
  const askedWho = params.get('p');
  if (L.PEOPLE.includes(askedWho)) { ui.who = askedWho; saveUi(); }
  if (!L.PEOPLE.includes(ui.who)) ui.who = 'paul';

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
   * Kitchen: counted in setTab (week, recipes, shop, dough), recipeScreen (panel:recipe,
   * panel:recipe-form), openSheet (sheet:day, sheet:plan, sheet:refused) and openCook (cook). */
  const Views = (() => {
    const APP = 'kitchen';                     // todo | morning | lift | kitchen | feeling | door
    const KEY = APP + '.views';                // apps on one origin share localStorage: keep the app in the key
    const hub = () => API;
    // The kitchen's own code as remembered above (the app's `code` is shadowed in here).
    const code = () => { const c = store.get('kitchen.code'); return CODE_RE.test(c || '') ? c : ''; };
    // Whose phone: the person the link names with ?p= (not the Week switch, which shows either
    // plan); '' when the link names no one.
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
  const drop = (type, id) => enqueue([deleteOp(type, id)]);

  const recipe = (id) => db[keyOf('recipe', id)];
  const dayRec = (id) => db[keyOf('day', id)];
  const dough = () => Object.assign({}, L.DOUGH_DEFAULT, db['dough:dough'] || {}, { id: 'dough' });
  const recipes = () => Object.values(db).filter((r) => r.type === 'recipe').sort((a, b) => a.title.localeCompare(b.title));

  // Restore a record as it was (for Undo), or remove it if it did not exist.
  function restore(type, id, prev) {
    if (prev) put(type, prev);
    else drop(type, id);
  }

  /* ---------- Dates ---------- */
  let weekOffset = 0;
  const today = () => L.localDate();
  const weekAt = (offset) => L.isoWeek(L.addDays(today(), offset * 7)).week;
  const weekNum = (week) => +week.slice(6);
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  function pizzaNights() {
    const t = today();
    const out = new Set();
    const d = dough();
    if (d.night && d.night >= t) out.add(d.night);
    for (const r of Object.values(db)) {
      if (r.type === 'day' && L.isPizzaNight(r)) {
        const date = L.dateOfDayId(r.id);
        if (date >= t) out.add(date);
      }
    }
    return [...out];
  }

  /* ---------- Rendering helpers ---------- */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const VEG = '<span class="pillv">Vegetarian</span>';

  // One meal of one person: '<week>:<day>:<who>:<meal>'.
  function dayView(id) {
    const rec = dayRec(id);
    if (!rec) return { title: 'Add ' + id.split(':')[3], cls: 'empty', side: '' };
    if (L.isPizzaNight(rec)) {
      const n = rec.servings || dough().count;
      return { title: 'Pizza night', cls: 'pizza', side: plural(n, 'pizza', 'pizzas') };
    }
    if (rec.kind === 'text') return { title: rec.text, cls: '', side: rec.servings ? String(rec.servings) : '' };
    const r = recipe(rec.recipeId);
    if (!r) return { title: 'Recipe removed', cls: 'gone', side: '' };
    return { title: r.title, cls: '', veg: !!r.veg, side: String(rec.servings || r.servings) };
  }

  /* ---------- Tabs ---------- */
  function renderTabs() {
    const planTab = ui.tab === 'week' || ui.tab === 'shop';
    const w = wide.matches;
    document.querySelector('.plan').classList.toggle('on', planTab);
    $('v-week').classList.toggle('on', ui.tab === 'week' || (w && planTab));
    $('v-shop').classList.toggle('on', ui.tab === 'shop' || (w && planTab));
    $('v-recipes').classList.toggle('on', ui.tab === 'recipes');
    $('v-dough').classList.toggle('on', ui.tab === 'dough');
    for (const b of document.querySelectorAll('.tab')) {
      const on = b.dataset.tab === ui.tab;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    for (const b of document.querySelectorAll('.pill-tab')) {
      const on = b.dataset.tab === 'week' ? planTab : b.dataset.tab === ui.tab;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
  }

  function setTab(t) {
    if (ui.tab === t) return;
    Views.view(t);
    if (t !== 'recipes' && dayRecipeOpen()) { fromDay = null; openRecipe = null; recipeScreen('home'); }
    ui.tab = t;
    saveUi();
    renderTabs();
    if (t === 'week') { railWeek = ''; renderWeek(); } // the tickets settle on the rail again
    if (t === 'recipes') flipAgain();
    window.scrollTo(0, 0);
    holdSpy = 0; // a glide still under way ends here
    spy(); // back on Recipes at the top: the index marks the first page
  }

  /* ---------- Week ---------- */
  let railWeek = ''; // the week whose tickets are on the rail; a new one drops them in again
  let railFrom = ''; // 'l' or 'r': the side a switch of week or plan came from
  let railFilled = new Set(); // days with a dinner at the last draw of this rail
  let railCounts = null; // [dinners, to buy] at the last draw, to tick a changed number over
  let flip = 0; // alternates an animation's name so the same one runs again
  let justCooked = ''; // the day just marked cooked: its line draws through once
  let dropTimer = 0;
  let quietRail = false; // back from a recipe: the tickets stay put, one of them is the morph's end

  /* A ticket you tap turns into the recipe, and the recipe back into its ticket: a blank sheet
   * of paper grows from the one to the other while the new screen fades in under it. (Not view
   * transitions: WebKit crashed snapshotting the torn paper.) */
  const canMorph = () => !!Element.prototype.animate && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  function morph(from, update, to) {
    const a = from && from.getBoundingClientRect();
    update();
    if (!canMorph() || !a || !a.width) return;
    const el = to();
    if (!el) return;
    const b = el.getBoundingClientRect();
    const top = Math.max(b.top, 0);
    const h = Math.min(b.bottom, innerHeight) - top;
    if (h <= 0) return;
    const at = (r, y, hh) => ({ left: r.left + 'px', top: y + 'px', width: r.width + 'px', height: hh + 'px' });
    const ghost = document.createElement('div');
    ghost.className = 'ghost';
    ghost.setAttribute('aria-hidden', 'true');
    document.body.append(ghost);
    const run = ghost.animate([
      { ...at(a, a.top, a.height), opacity: 1 },
      { ...at(b, top, h), opacity: 1, offset: 0.75 },
      { ...at(b, top, h), opacity: 0 },
    ], { duration: kitMs('--t-sheet', 450), easing: kitEase() });
    el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.4 }, { opacity: 1 }], { duration: kitMs('--t-sheet', 450), easing: kitEase() });
    run.onfinish = run.oncancel = () => ghost.remove();
  }
  const recipeCard = () => document.querySelector('#recipeView .rcard');
  // What a ticket says on its right: "× 2" for servings, "2 pizzas" as it is.
  const sideText = (side) => (/^\d+$/.test(side) ? '× ' + side : side);
  // Cooked is a tick on the week, 'c:<day>:<who>:<meal>', so it needs nothing new on the Worker.
  const cookedId = (mealId) => mealId.slice(0, mealId.indexOf(':')) + '|c:' + mealId.slice(mealId.indexOf(':') + 1);
  const isCooked = (mealId) => !!(db[keyOf('tick', cookedId(mealId))] || {}).on;
  // The kit's glyphs (PAUL AGENTS/kit-icons/icons.svg) that the app draws from here; index.html's
  // sprite holds the rest. Generated: npm run icons-check -- --fix. Don't edit between the lines.
  const KIT = {
    // kit:begin
      'plus': '<path d="M12 5v14M5 12h14"/>',
      'minus': '<path d="M5 12h14"/>',
      'check': '<path d="M5 11.5l4.5 4.5L19 6.5"/>',
      'cooked': '<circle cx="12" cy="12" r="8.25"/><path d="M8.4 12.3l2.5 2.5 4.8-5"/>',
      'pantry': '<path d="M3.45 10.55L12 2.95l8.55 7.6M5.825 8.65v8.55a1.425 1.425 0 0 0 1.425 1.425h9.5a1.425 1.425 0 0 0 1.425-1.425V8.65"/><rect x="9.863" y="10.55" width="4.275" height="4.275" rx=".95"/>',
      'redo': '<path d="M5 12.5a7.5 7.5 0 1 0 2.6-5.7M5 4.5v4h4"/>',
      'edit': '<path d="M15 5l4 4L9.5 18.5H5.5v-4zM13 7l4 4"/>',
      'calendar': '<rect x="3.75" y="5.5" width="16.5" height="15" rx="3.5"/><path d="M3.75 10.5h16.5M8 3.5v4M16 3.5v4"/>',
      'user': '<circle cx="12" cy="8" r="3.75"/><path d="M5 20a7 7 0 0 1 14 0"/>',
      'clock': '<circle cx="12" cy="12" r="8.25"/><path d="M12 7.5V12l3 2"/>',
      'play': '<path d="M8.5 5.5v13l10.5-6.5z" fill="currentColor"/>',
      'leaf': '<path d="M5.5 18.5c0-8 5-13 14-14-1 9-6 14-14 14zM5.5 18.5l6.5-6.5"/>',
    // kit:end
  };
  const kitSvg = (name, size, cls = 'ico') => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" class="${cls}" aria-hidden="true">${KIT[name]}</svg>`;
  const ICON = {
    plus: kitSvg('plus', 22),
    cart: '<svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-cart"/></svg>',
    check: kitSvg('check', 20),
    cooked: kitSvg('cooked', 22),
  };
  function renderWeek() {
    const week = weekAt(weekOffset);
    const t = today();
    $('weekLabel').textContent = L.weekRange(week);
    $('weekTitle').textContent = 'Week ' + weekNum(week);
    $('thisWeek').hidden = weekOffset === 0;
    $('whoSeg').dataset.on = ui.who;
    for (const b of document.querySelectorAll('[data-who]')) b.setAttribute('aria-checked', String(b.dataset.who === ui.who));
    $('days').classList.toggle('wait', notYet());
    if (notYet()) {
      $('days').innerHTML = `<p class="empty-note">${esc(waitNote())}</p>`;
      $('mixBanner').hidden = true;
      return;
    }
    const sameRail = railWeek === week + ui.who;
    const filled = new Set();
    // Dinner always shows; breakfast and lunch only once one is planned.
    $('days').innerHTML = L.weekDays(week).map((d) => {
      const isToday = d.date === t;
      const meals = L.MEALS.filter((m) => m === 'dinner' || dayRec(L.mealId(d.id, ui.who, m)));
      // A day with only dinner reads like before; the names show once there is more.
      const named = meals.length > 1;
      // His calendar has something over dinner that day (set by the hub; no title reaches here).
      const out = st.away.includes(d.date) ? L.PERSON_NAME.paul + ' out' : '';
      const views = meals.map((m) => dayView(L.mealId(d.id, ui.who, m)));
      // A ticket on the rail: the meal's name over what it is once there is more than dinner;
      // recipe titles without their bracket, so they fit half the width.
      const dinnerId = L.mealId(d.id, ui.who, 'dinner');
      const cooked = isCooked(dinnerId);
      const lines = meals.map((m, i) => {
        const v = views[i];
        const title = v.cls ? v.title : L.shortTitle(v.title);
        // An empty dinner is an empty clip: just a plus, its name for the screen reader.
        const what = v.cls === 'empty' ? `<span class="day-title empty"><span class="sr">${esc(title)}</span>${ICON.plus}</span>`
          : `<span class="day-title${v.cls ? ' ' + v.cls : ''}"><span class="ttl${m === 'dinner' && cooked ? ' struck' + (justCooked === dinnerId ? ' draw' : '') : ''}">${esc(title)}</span></span>`;
        return `<span class="meal meal-${m}${named ? '' : ' solo'}" data-m="${m}">${named ? `<span class="meal-name">${L.MEAL_NAME[m]}</span>` : ''}`
          + `<span class="meal-what">${what}${v.veg ? VEG : ''}`
          + `${m === 'dinner' && out ? `<span class="away">${esc(out)}</span>` : ''}</span>`
          + `<span class="day-side"><span class="srv">${esc(sideText(v.side))}</span></span></span>`;
      });
      const empty = views.every((v) => v.cls === 'empty');
      if (!empty) filled.add(d.id);
      const fresh = sameRail && !empty && !railFilled.has(d.id);
      const past = d.date < t && !empty;
      const said = meals.map((m, i) => L.MEAL_NAME[m] + ' ' + views[i].title).join(', ') + (out ? ', ' + out : '') + (cooked ? ', cooked' : '');
      // Tonight's dinner, once planned, can be marked cooked (and unmarked) from its ticket.
      const canCook = isToday && dayRec(dinnerId);
      return `<div class="slot${fresh ? ' fresh' : ''}"><button type="button" class="day${isToday ? ' today' : ''}${empty ? ' empty' : ''}${past ? ' past' : ''}${cooked ? ' cooked' : ''}" data-day="${d.id}"${isToday ? ' aria-current="date"' : ''} aria-label="${esc(d.name + ' ' + d.dayNum + ': ' + said)}">`
        + `<span class="day-when"><b>${d.short}</b><span>${d.dayNum}</span>${isToday ? '<em class="tonight" aria-hidden="true">Tonight</em>' : ''}</span>`
        + `<span class="day-what">${lines.join('')}</span>`
        + '</button>'
        + (canCook ? `<button type="button" class="cook-btn${cooked ? ' on' : ''}" data-cooked="${dinnerId}" aria-pressed="${cooked}" aria-label="Cooked">${ICON.cooked}</button>` : '')
        + '</div>';
    }).join('')
      + totalTicket(week, sameRail);
    railFilled = filled;
    if (!sameRail && quietRail) { railWeek = week + ui.who; quietRail = false; }
    if (!sameRail && railWeek !== week + ui.who) {
      railWeek = week + ui.who;
      $('days').classList.remove('drop', 'from-l', 'from-r');
      void $('days').offsetWidth; // start the drop again
      $('days').classList.add('drop');
      if (railFrom) $('days').classList.add('from-' + railFrom);
      railFrom = '';
      // Once they are in, a redraw (a sync, a tick) leaves the tickets where they are.
      clearTimeout(dropTimer);
      dropTimer = setTimeout(() => $('days').classList.remove('drop', 'from-l', 'from-r'), 700);
    }
    const due = L.mixDueToday(pizzaNights(), dough().gf, t);
    $('mixBanner').hidden = !due;
    if (due) $('mixText').innerHTML = `<b>Mix the dough today</b> for ${esc(L.dayName(due))}'s pizza night.`;
  }

  // The eighth slot on the rail: the week's total, which opens Shopping (on a laptop the list
  // is beside the week, so it hides there).
  // The number, the cart and what is left to buy; a number that changed ticks over.
  function totalTicket(week, sameRail) {
    const list = L.shoppingList(week, db);
    const n = L.weekDays(week).filter((d) => dayRec(L.mealId(d.id, ui.who, 'dinner'))).length;
    const was = sameRail ? railCounts : null;
    railCounts = [n, list.toBuy];
    const tick = (i) => (was && was[i] !== railCounts[i] ? ` tick${flip % 2 ? '' : '2'}` : '');
    if (was && (was[0] !== n || was[1] !== list.toBuy)) flip++;
    const said = plural(n, 'dinner', 'dinners') + ' for ' + L.PERSON_NAME[ui.who] + '. ' + (list.total ? (list.toBuy ? list.toBuy + ' to buy' : 'All bought') : 'Shopping');
    return `<button type="button" class="tk-total" data-goshop aria-label="${esc(said)}"><b class="num"><span class="${tick(0)}">${n}</span></b>`
      + `<span class="tk-go">${ICON.cart}<span class="num"><span class="${tick(1)}">${list.total && !list.toBuy ? kitSvg('check', 20) : list.toBuy || ''}</span></span></span></button>`;
  }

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

  const sheetHead = (label, title) => `<div class="sheet-head"><div class="titles"><h2 id="sheetTitle">${esc(title)}</h2><span class="label">${esc(label)}</span></div><button type="button" class="round" data-close aria-label="Close"><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-close"/></svg></button></div>`;

  // The recipes planned most (any week, either plan), the latest first among equals; the one on
  // the meal now leads. A week is planned from about ten recipes, so these come before the A to Z.
  function oftenPicked(curId, n) {
    const seen = new Map(); // recipeId -> [times, last]
    for (const r of Object.values(db)) {
      if (r.type !== 'day' || r.kind !== 'recipe' || !recipe(r.recipeId)) continue;
      const x = seen.get(r.recipeId) || [0, 0];
      seen.set(r.recipeId, [x[0] + 1, Math.max(x[1], r.updatedAt || 0)]);
    }
    const ids = [...seen].sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1]).map(([id]) => id);
    if (curId && recipe(curId)) ids.unshift(curId);
    return [...new Set(ids)].slice(0, n).map(recipe);
  }

  // Under seven recipes, all of them; otherwise the often planned ones and "All N recipes",
  // and the whole list once asked for or searched.
  function pickListHtml(curId, q, full) {
    const all = recipes();
    const f = String(q || '').toLowerCase().trim();
    const often = !f && !full && all.length > 6 ? oftenPicked(curId, 5) : [];
    const list = f ? all.filter((r) => r.title.toLowerCase().includes(f)) : often.length ? often : all;
    if (!list.length) return `<p class="empty-note">${all.length ? 'No recipe with that name.' : notYet() ? esc(waitNote()) : 'No recipes yet. Add them in Recipes.'}</p>`;
    return list.map((r) => `<button type="button" class="pick${r.id === curId ? ' cur' : ''}" data-pick="${r.id}"><span>${esc(r.title)}</span>${r.veg ? VEG : r.time ? `<small>${esc(r.time)}</small>` : ''}</button>`).join('')
      + (often.length ? `<button type="button" class="pick pick-all" data-allpicks>All ${all.length} recipes<svg width="18" height="18" class="ico" aria-hidden="true"><use href="#i-chev-r"/></svg></button>` : '');
  }

  const PLACEHOLDER = { breakfast: 'Overnight oats, toast', lunch: 'Leftovers, a sandwich', dinner: 'Leftovers, dinner at friends' };
  const otherOf = (who) => L.PEOPLE.find((p) => p !== who);

  // The sheet for one meal of the person whose plan is on screen; the meal row switches meals.
  // Dinner only, unless asked: the meal row shows once breakfast or lunch is planned that day,
  // the sheet is for one of them, or "Breakfast or lunch" is tapped.
  function daySheetHtml(day, meal, meals) {
    const who = ui.who;
    const showMeals = meals || meal !== 'dinner' || L.MEALS.some((m) => m !== 'dinner' && dayRec(L.mealId(day, who, m)));
    const id = L.mealId(day, who, meal);
    const rec = dayRec(id);
    const date = L.dateOfDayId(day);
    const r = rec && rec.kind === 'recipe' ? recipe(rec.recipeId) : null;
    // Paul mostly cooks for himself: a new meal on his plan starts at one serving.
    const servings = (rec && rec.servings) || (r && r.servings) || (L.isPizzaNight(rec) ? dough().count : meal === 'dinner' && who !== 'paul' ? 2 : 1);
    const many = recipes().length;
    const other = otherOf(who);
    const html = sheetHead(`${L.PERSON_NAME[who]}, ${L.dayName(date)}`, L.dayMonth(date))
      + (showMeals ? `<div class="seg meals" role="radiogroup" aria-label="Meal">${L.MEALS.map((m) => `<button type="button" role="radio" data-meal="${m}" aria-checked="${m === meal}">${L.MEAL_NAME[m]}${m !== meal && dayRec(L.mealId(day, who, m)) ? '<span class="dot" aria-label=", planned"></span>' : ''}</button>`).join('')}</div>` : '')
      + `<div class="set-row"><span id="srvLabel">${L.isPizzaNight(rec) ? 'Pizzas' : 'Servings'}</span><div class="stepper"><button type="button" data-srv="-1" aria-label="Fewer">${kitSvg('minus', 18)}</button><span id="srvVal">${servings}</span><button type="button" data-srv="1" aria-label="More">${kitSvg('plus', 18)}</button></div></div>`
      + '<span class="label">Write it</span>'
      + `<form class="write" id="writeForm" autocomplete="off"><label class="sr" for="writeInput">${L.MEAL_NAME[meal]}</label><input id="writeInput" maxlength="200" enterkeyhint="done" placeholder="${PLACEHOLDER[meal]}" value="${rec && rec.kind === 'text' && !L.isPizzaText(rec.text) ? esc(rec.text) : ''}"><button type="submit" class="btn btn-red">Save</button></form>`
      // Pizza night is a dinner they plan most weeks: one tap, above the recipes.
      + (meal === 'dinner' ? '<button type="button" class="btn btn-soft btn-mid quick" data-act="pizza">Pizza night</button>' : '')
      + '<span class="label">Or pick a recipe</span>'
      + (many > 6 ? '<label class="sr" for="pickFind">Find a recipe</label><input id="pickFind" class="find" type="search" placeholder="Find a recipe" autocomplete="off">' : '')
      + `<div class="card picks" id="picks">${pickListHtml(r && r.id)}</div>`
      + (rec ? '<div class="sheet-actions">'
        + `<button type="button" class="btn btn-line" data-act="copy">Same for ${L.PERSON_NAME[other]}</button>`
        + `<button type="button" class="btn btn-line" data-act="clear">Clear ${meal}</button>`
        + '</div>' : '')
      + (showMeals ? '' : '<button type="button" class="quiet" data-act="meals">Breakfast or lunch</button>');
    return { html, state: { kind: 'day', day, meal, id, servings, touched: false, meals: showMeals } };
  }

  function openDaySheet(day, meal = 'dinner') {
    const v = daySheetHtml(day, meal);
    openSheet(v.state, v.html);
  }

  function switchMeal(meal) {
    const v = daySheetHtml(sheet.day, meal, sheet.meals);
    sheet = v.state;
    $('sheetBody').innerHTML = v.html;
    const b = $('sheetBody').querySelector(`[data-meal="${meal}"]`);
    if (b) b.focus({ preventScroll: true });
  }

  function saveDay(id, fields) {
    const prev = dayRec(id);
    put('day', Object.assign({ id, recipeId: null, text: '', servings: null }, fields));
    return prev;
  }

  function daySheetAction(e) {
    const s = sheet;
    const rec = dayRec(s.id);
    const mealBtn = e.target.closest('[data-meal]');
    if (mealBtn) { if (mealBtn.dataset.meal !== s.meal) switchMeal(mealBtn.dataset.meal); return; }
    const srv = e.target.closest('[data-srv]');
    if (srv) {
      s.servings = Math.min(50, Math.max(1, s.servings + Number(srv.dataset.srv)));
      s.touched = true;
      $('srvVal').textContent = s.servings;
      if (rec) saveDay(s.id, { kind: rec.kind, recipeId: rec.recipeId || null, text: rec.text || '', servings: s.servings });
      return;
    }
    if (e.target.closest('[data-allpicks]')) {
      const first = recipes().length > 5 ? 5 : 0; // the first recipe that was not on show
      $('picks').innerHTML = pickListHtml(rec && rec.recipeId, '', true);
      const b = $('picks').querySelectorAll('.pick')[first];
      if (b) b.focus({ preventScroll: true });
      return;
    }
    const pick = e.target.closest('[data-pick]');
    if (pick) {
      saveDay(s.id, { kind: 'recipe', recipeId: pick.dataset.pick, servings: s.servings });
      closeSheet();
      return;
    }
    const act = e.target.closest('[data-act]');
    if (!act) return;
    if (act.dataset.act === 'meals') {
      const v = daySheetHtml(s.day, s.meal, true);
      sheet = Object.assign(v.state, { servings: s.servings, touched: s.touched });
      $('sheetBody').innerHTML = v.html;
      const b = $('sheetBody').querySelector('[data-meal="breakfast"]');
      if (b) b.focus({ preventScroll: true });
      return;
    }
    if (act.dataset.act === 'pizza') {
      saveDay(s.id, { kind: 'pizza', servings: s.touched || L.isPizzaNight(rec) ? s.servings : dough().count });
      closeSheet();
    } else if (act.dataset.act === 'copy' && rec) {
      const other = otherOf(ui.who);
      const id = L.mealId(s.day, other, s.meal);
      const prev = saveDay(id, { kind: rec.kind, recipeId: rec.recipeId || null, text: rec.text || '', servings: rec.servings || null });
      closeSheet();
      toast(`Copied to ${L.PERSON_NAME[other]}'s ${s.meal}.`, () => restore('day', id, prev));
    } else if (act.dataset.act === 'clear') {
      const prev = rec;
      const id = s.id;
      drop('day', id);
      closeSheet();
      toast(`Cleared ${L.dayName(L.dateOfDayId(id))}'s ${s.meal}.`, () => restore('day', id, prev));
    }
  }

  function daySheetWrite(e) {
    e.preventDefault();
    const s = sheet;
    const text = L.cleanLine($('writeInput').value, 200);
    if (!text) { $('writeInput').focus(); return; }
    const rec = dayRec(s.id);
    // Just "pizza" is a pizza night: the dough's reminder and the toppings follow it.
    if (L.isPizzaText(text)) saveDay(s.id, { kind: 'pizza', servings: s.touched || L.isPizzaNight(rec) ? s.servings : dough().count });
    else saveDay(s.id, { kind: 'text', text, servings: s.touched || (rec && rec.servings) ? s.servings : null });
    closeSheet();
  }

  /* Plan it: choose a day for a recipe. */
  function planSheetHtml() {
    const s = sheet;
    const r = recipe(s.recipeId);
    const week = weekAt(s.offset);
    const t = today();
    const whoList = ['both', ...L.PEOPLE];
    const shown = s.who === 'both' ? ui.who : s.who; // whose plan the free or taken days show
    return sheetHead('Plan it', r ? r.title : '')
      + `<div class="seg" role="radiogroup" aria-label="For">${whoList.map((w) => `<button type="button" role="radio" data-pwho="${w}" aria-checked="${w === s.who}">${w === 'both' ? 'Both' : L.PERSON_NAME[w]}</button>`).join('')}</div>`
      + (s.meals || s.meal !== 'dinner' ? `<div class="seg meals" role="radiogroup" aria-label="Meal">${L.MEALS.map((m) => `<button type="button" role="radio" data-pmeal="${m}" aria-checked="${m === s.meal}">${L.MEAL_NAME[m]}</button>`).join('')}</div>` : '')
      + `<div class="head"><span class="label">Week ${weekNum(week)}, ${esc(L.weekRange(week))}</span><div class="arrows"><button type="button" class="round" data-pweek="-1" aria-label="Previous week"><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-chev-l"/></svg></button><button type="button" class="round" data-pweek="1" aria-label="Next week"><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-chev-r"/></svg></button></div></div>`
      + '<div class="card">' + L.weekDays(week).map((d) => {
        const v = dayView(L.mealId(d.id, shown, s.meal));
        return `<button type="button" class="planday${d.date === t ? ' today' : ''}" data-plan="${d.id}"><span class="day-when"><b>${d.short}</b><span>${d.dayNum}</span></span><span class="now${v.cls === 'empty' ? ' empty' : ''}">${esc(v.cls === 'empty' ? 'Free' : v.title)}</span></button>`;
      }).join('') + '</div>'
      + (s.meals || s.meal !== 'dinner' ? '' : '<button type="button" class="quiet" data-pmeals>Breakfast or lunch</button>');
  }

  function openPlanSheet(recipeId, servings) {
    openSheet({ kind: 'plan', recipeId, servings, offset: weekOffset, who: 'both', meal: 'dinner' }, '');
    $('sheetBody').innerHTML = planSheetHtml();
  }

  function planSheetAction(e) {
    const s = sheet;
    const pw = e.target.closest('[data-pweek]');
    if (pw) {
      s.offset += Number(pw.dataset.pweek);
      $('sheetBody').innerHTML = planSheetHtml();
      return;
    }
    if (e.target.closest('[data-pmeals]')) {
      s.meals = true;
      $('sheetBody').innerHTML = planSheetHtml();
      return;
    }
    const pick = e.target.closest('[data-pwho], [data-pmeal]');
    if (pick) {
      if (pick.dataset.pwho) s.who = pick.dataset.pwho;
      else s.meal = pick.dataset.pmeal;
      $('sheetBody').innerHTML = planSheetHtml();
      return;
    }
    const pd = e.target.closest('[data-plan]');
    if (!pd) return;
    const day = pd.dataset.plan;
    closeSheet();
    // Servings not set on the recipe page: one when it is for Paul alone, else the recipe's own.
    const r = recipe(s.recipeId);
    const servings = s.servings || (s.who === 'paul' ? 1 : (r && r.servings) || null);
    planFor(day, s.who === 'both' ? L.PEOPLE : [s.who], s.meal, { kind: 'recipe', recipeId: s.recipeId, servings },
      `Planned for ${L.longDate(L.dateOfDayId(day))}.`);
  }

  // Put the same meal in one or both plans, with one Undo for all of it.
  function planFor(day, people, meal, fields, said) {
    const prev = people.map((p) => [L.mealId(day, p, meal), dayRec(L.mealId(day, p, meal))]);
    enqueue(prev.map(([id]) => upsertOp('day', Object.assign({ id, recipeId: null, text: '', servings: null }, fields))));
    toast(said, () => enqueue(prev.map(([id, was]) => was ? upsertOp('day', was) : deleteOp('day', id))));
  }

  /* ---------- Shopping ---------- */

  /* One ticket per aisle, walked one at a time: first "Got these?" (what keeps: rice, tins,
   * spices; have it, or need it), then each aisle of what to buy, then the pantry things that
   * were needed. A tap draws a line through; a finished ticket goes quiet and the next one
   * comes in. */
  let shopTicket = ''; // the ticket on screen, by key
  let shopShown = ''; // the ticket at the last draw, so only a change slides in
  let shopFrom = 'r';
  let justTicked = ''; // the line just ticked: its line draws through once
  let lastHad = ''; // the Got these? line marked had last
  let shopLeftWas = null;

  function shopTickets(list) {
    const out = [];
    const check = list.check.flatMap((g) => g.lines);
    if (check.length || list.staples.length) out.push({ key: 'home', name: 'Got these?', home: true, lines: check, done: check.every((l) => l.on || l.need) });
    for (const g of list.buy) out.push({ key: g.aisle, name: g.name, lines: g.lines, done: g.lines.every((l) => l.on) });
    const need = check.filter((l) => l.need);
    if (need.length) out.push({ key: 'need', name: 'Pantry', lines: need, done: need.every((l) => l.on) });
    return out;
  }

  function shopLineHtml(l, home) {
    const struck = home ? l.on && !l.need : l.on;
    const name = `<span class="sname"><span class="ttl${struck ? ' struck' + (justTicked === l.key ? ' draw' : '') : ''}">${esc(l.name)}</span></span><span class="sqty">${esc(l.qty)}</span>`;
    if (home) {
      const have = l.on && !l.need;
      return `<div class="sline home${have ? ' have' : ''}">${name}`
        // "Always" (stop listing it every week) only on the line just marked had, not on every one.
        + (have && !l.extraId && lastHad === l.key ? `<button type="button" class="always" data-staple="${esc(l.key)}" data-name="${esc(l.name)}" aria-label="Always have ${esc(l.name)}: stop listing it">Always</button>` : '')
        + `<button type="button" class="hv${have ? ' on' : ''}" data-have="${esc(l.key)}" aria-pressed="${have}" aria-label="Have ${esc(l.name)}">${ICON.check}</button>`
        + `<button type="button" class="nd${l.need ? ' on' : ''}" data-need="${esc(l.key)}" aria-pressed="${l.need}" aria-label="Need ${esc(l.name)}">${ICON.cart}</button></div>`;
    }
    return `<div class="sline"><button type="button" class="stick" role="checkbox" aria-checked="${l.on}" data-tick="${esc(l.key)}">${name}</button>`
      + (l.extraId ? `<button type="button" class="sdel" data-delx="${l.extraId}" aria-label="Remove ${esc(l.name)}"><svg width="18" height="18" class="ico" aria-hidden="true"><use href="#i-close"/></svg></button>` : '')
      + '</div>';
  }

  function renderShop() {
    const week = weekAt(weekOffset);
    const list = L.shoppingList(week, db);
    const tickets = shopTickets(list);
    $('shopWeek').textContent = 'Week ' + weekNum(week);
    const n = list.left;
    const changed = shopLeftWas !== null && shopLeftWas !== n;
    if (changed) flip++;
    shopLeftWas = n;
    $('shopLeftN').innerHTML = !list.total ? 'Shopping'
      : n ? `<span class="num"><span class="${changed ? 'tick' + (flip % 2 ? '' : '2') : ''}">${n}</span></span><small>to go</small>` : 'All got';
    if (!tickets.length) {
      $('shopPips').innerHTML = '';
      $('shopList').innerHTML = `<p class="empty-note">${notYet() ? esc(waitNote()) : 'Nothing to buy yet. Plan a recipe in the week, or add an item.'}</p>`;
      shopShown = '';
      return;
    }
    let at = tickets.findIndex((x) => x.key === shopTicket);
    if (at < 0) { at = tickets.findIndex((x) => !x.done); if (at < 0) at = 0; }
    const tk = tickets[at];
    shopTicket = tk.key;
    $('shopPips').innerHTML = tickets.map((x, i) => `<button type="button" class="pip${i === at ? ' on' : ''}${x.done ? ' done' : ''}" data-ticket="${x.key}" aria-label="${esc(x.name)}${x.done ? ', done' : ''}"${i === at ? ' aria-current="true"' : ''}></button>`).join('');
    const all = list.total > 0 && list.left === 0;
    const slide = shopShown && shopShown !== tk.key ? ` in-${shopFrom}${flip % 2 ? '' : '2'}` : '';
    shopShown = tk.key;
    const handled = tk.lines.filter((l) => (tk.home ? l.on || l.need : l.on)).length;
    const staples = tk.home && list.staples.length
      ? `<div class="staples" aria-label="Always in the house">${list.staples.map((x) => `<button type="button" class="staple" data-unstaple="${esc(x.key)}" data-name="${esc(x.name)}" aria-label="Put ${esc(x.name)} back on the list">${esc(x.name)}</button>`).join('')}</div>`
      : '';
    $('shopList').innerHTML = (all
      ? `<div class="alldone">${ICON.check}<button type="button" class="round" data-untick aria-label="Untick all">${kitSvg('redo', 20)}</button></div>`
      : '')
      + `<div class="sticket${tk.done ? ' done' : ''}${slide}" id="sticket">`
      + `<div class="st-head"><span class="st-name">${tk.home ? kitSvg('pantry', 18) : ''}${esc(tk.name)}</span><span class="st-n">${handled}/${tk.lines.length}</span></div>`
      + `<div class="slines">${tk.lines.map((l) => shopLineHtml(l, tk.home)).join('')}</div>${staples}</div>`
      + (tickets.length > 1
        ? `<div class="tnav"><button type="button" class="round" data-tgo="-1" aria-label="Previous aisle"${at === 0 ? ' disabled' : ''}><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-chev-l"/></svg></button>`
          + `<button type="button" class="round" data-tgo="1" aria-label="Next aisle"${at === tickets.length - 1 ? ' disabled' : ''}><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-chev-r"/></svg></button></div>`
        : '');
  }

  function goTicket(key, from) {
    if (key === shopTicket) return;
    shopFrom = from;
    shopTicket = key;
    flip++;
    renderShop();
  }
  function stepTicket(by) {
    const tickets = shopTickets(L.shoppingList(weekAt(weekOffset), db));
    const at = tickets.findIndex((x) => x.key === shopTicket);
    const to = tickets[at + by];
    if (to) goTicket(to.key, by > 0 ? 'r' : 'l');
  }
  // Once the ticket on screen is all done, the next open one comes in after a moment.
  let nextTimer = 0;
  function nextIfDone() {
    clearTimeout(nextTimer);
    const tickets = shopTickets(L.shoppingList(weekAt(weekOffset), db));
    const cur = tickets.find((x) => x.key === shopTicket);
    if (!cur || !cur.done) return;
    nextTimer = setTimeout(() => {
      const now = shopTickets(L.shoppingList(weekAt(weekOffset), db));
      const at = now.findIndex((x) => x.key === shopTicket);
      if (at < 0 || !now[at].done) return;
      const next = now.slice(at + 1).find((x) => !x.done) || now.find((x) => !x.done);
      if (next) goTicket(next.key, now.indexOf(next) > at ? 'r' : 'l');
    }, 700);
  }

  function tick(key) {
    const week = weekAt(weekOffset);
    const id = week + '|' + key;
    const cur = db[keyOf('tick', id)];
    const on = !(cur && cur.on);
    justTicked = on ? key : '';
    put('tick', { id, on });
    justTicked = '';
    nextIfDone();
  }
  // A Check line: have it (ticked) or need it (bought with the rest, from the Pantry ticket).
  function haveLine(key, need) {
    const week = weekAt(weekOffset);
    const t = db[keyOf('tick', week + '|' + key)];
    const n = db[keyOf('tick', week + '|n:' + key)];
    const isNeed = !!(n && n.on);
    const isHave = !!(t && t.on) && !isNeed;
    const ops = need
      ? [upsertOp('tick', { id: week + '|n:' + key, on: !isNeed }), upsertOp('tick', { id: week + '|' + key, on: false })]
      : [upsertOp('tick', { id: week + '|' + key, on: !isHave }), upsertOp('tick', { id: week + '|n:' + key, on: false })];
    justTicked = !need && !isHave ? key : '';
    lastHad = justTicked;
    enqueue(ops);
    justTicked = '';
    nextIfDone();
  }

  function untickAll() {
    const week = weekAt(weekOffset);
    const list = L.shoppingList(week, db);
    const ops = [];
    for (const g of list.groups) {
      for (const l of g.lines) {
        if (l.on) ops.push(upsertOp('tick', { id: week + '|' + l.key, on: false }));
        if (l.need) ops.push(upsertOp('tick', { id: week + '|n:' + l.key, on: false }));
      }
    }
    shopTicket = '';
    if (ops.length) enqueue(ops);
  }

  function addExtra(e) {
    e.preventDefault();
    const input = $('addInput');
    const text = L.cleanLine(input.value, 200);
    if (!text) return;
    put('extra', { id: newId(), week: weekAt(weekOffset), text, qty: '', aisle: L.guessAisle(text) });
    input.value = '';
    input.focus();
  }

  // In the house as a rule: off the list in every week, until put back.
  function setStaple(key, name, on) {
    const prev = db[keyOf('staple', key)];
    put('staple', { id: key, on });
    toast(on ? `${name} is under Always in the house.` : `${name} is back on the list.`, () => restore('staple', key, prev));
  }

  function removeExtra(id) {
    const prev = db[keyOf('extra', id)];
    if (!prev) return;
    drop('extra', id);
    toast(`Removed ${prev.text}.`, () => restore('extra', id, prev));
  }

  /* ---------- Recipes ---------- */
  let openRecipe = null; // id of the recipe on screen
  let openServings = 0;
  let confirmDelete = false;
  let editing = undefined; // undefined: no form; null: a new recipe; id: editing that one
  // A recipe opened from the Week tab: { day, meal, recipeId }. Back goes to the week, Change to its sheet.
  let fromDay = null;
  let weekY = 0;
  const dayRecipeOpen = () => !!fromDay && openRecipe === fromDay.recipeId;

  function openDayRecipe(day, meal, rec) {
    weekY = window.scrollY;
    fromDay = { day, meal, recipeId: rec.recipeId };
    openRecipe = rec.recipeId;
    openServings = rec.servings || 0;
    srvWas = 0;
    confirmDelete = false;
    renderRecipes();
    recipeScreen('view');
    setTab('recipes');
  }

  function backToWeek() {
    fromDay = null;
    openRecipe = null;
    recipeScreen('home');
    setTab('week');
    window.scrollTo(0, weekY);
  }

  // Leaving the list keeps its place, so Back comes to the same spot in the book.
  let listY = 0;
  let shownAt = ''; // for Views: 'view:<recipe id>', 'form' or 'home', as last shown
  function recipeScreen(which) {
    // Views: a recipe opened (from the list or a ticket) or the form; not the way back from the form.
    const at = which === 'view' ? 'view:' + openRecipe : which;
    if (at !== shownAt && which !== 'home' && !(which === 'view' && shownAt === 'form')) Views.view(which === 'view' ? 'panel:recipe' : 'panel:recipe-form');
    shownAt = at;
    if (!$('recipesHome').hidden && which !== 'home') listY = window.scrollY;
    $('recipesHome').hidden = which !== 'home';
    $('recipeView').hidden = which !== 'view';
    $('recipeForm').hidden = which !== 'form';
    // Back on the list at the same spot: the index keeps the letter it had, not a fresh guess.
    if (which === 'home') holdSpy = Date.now() + 300;
    window.scrollTo(0, which === 'home' ? listY : 0);
    if (which === 'home') flipAgain();
  }

  // The list is an index you scroll through: each letter over its own card of recipes, one
  // after another, with a thumb index down the right edge. Tap or drag the index to jump to a letter; the index
  // follows along as you scroll. Searching shows every match on one page.
  const LETTERS = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#'];
  const COUNT_WORDS = ['no recipes', 'one recipe', 'two recipes', 'three recipes', 'four recipes', 'five recipes', 'six recipes', 'seven recipes', 'eight recipes', 'nine recipes', 'ten recipes'];
  const LEAF = kitSvg('leaf', 15, 'leaf') + '<span class="sr">, vegetarian</span>';
  let bookAt = null; // the letter whose section is at the top of the screen
  let holdSpy = 0; // while a jump scrolls, the index keeps the letter jumped to
  // What was last written, since the browser reads markup back in its own spelling.
  let drawnPages = '';
  let drawnThumbs = '';

  const countWords = (n) => COUNT_WORDS[n] || n + ' recipes';
  const letterName = (x) => (x === '#' ? 'Other' : x);
  const pageId = (x) => 'page-' + (x === '#' ? 'num' : x);
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Accents fold to their letter (Ñ is N); a title that starts with a digit goes on the # page.
  function letterOf(title) {
    const c = title.normalize('NFD').replace(/[^A-Za-z0-9]/g, '').charAt(0).toUpperCase();
    return LETTERS.includes(c) ? c : '#';
  }
  function bookOf(all) {
    const by = {};
    for (const r of all) (by[letterOf(r.title)] ||= []).push(r);
    return { by, used: LETTERS.filter((x) => by[x]) };
  }
  // That letter, or the next one that has recipes, or the last one.
  function landOn(x, used) {
    if (used.includes(x)) return x;
    const i = LETTERS.indexOf(x);
    return used.find((u) => LETTERS.indexOf(u) > i) || used[used.length - 1];
  }

  function entryHtml(r) {
    return `<button type="button" class="entry" data-recipe="${r.id}"><span class="e-title">${esc(r.title)}${r.veg ? LEAF : ''}</span>`
      + (r.time ? `<span class="e-time">${esc(r.time)}</span>` : '')
      + '</button>';
  }

  function pageHtml(x, book) {
    const list = book.by[x];
    return `<section class="idx" id="${pageId(x)}" data-letter="${x}">`
      + `<h2 class="idx-letter"><span aria-hidden="true">${x}</span><span class="sr">${letterName(x)}, ${countWords(list.length)}</span></h2>`
      + `<div class="card">${list.map(entryHtml).join('')}</div>`
      + '</section>';
  }

  function drawThumbs(book) {
    const html = LETTERS.filter((x) => x !== '#' || book.by['#']).map((x) => (book.by[x]
      ? `<button type="button" class="thumb" data-letter="${x}" aria-label="${letterName(x)}, ${countWords(book.by[x].length)}">${x}</button>`
      : `<span class="thumb empty" data-letter="${x}" aria-hidden="true">${x}</span>`)).join('');
    // Sync redraws every few seconds: leave the index alone when nothing changed, and keep
    // the focus on its letter when it is drawn anew.
    const box = $('thumbs');
    if (drawnThumbs !== html) {
      drawnThumbs = html;
      const had = box.contains(document.activeElement) ? document.activeElement.dataset.letter : null;
      box.innerHTML = html;
      const again = had && box.querySelector(`button[data-letter="${had}"]`);
      if (again) again.focus({ preventScroll: true });
    }
    markThumb();
  }
  function markThumb() {
    for (const t of $('thumbs').children) {
      const on = t.dataset.letter === bookAt;
      t.classList.toggle('on', on);
      if (t.tagName !== 'BUTTON') continue;
      if (on) t.setAttribute('aria-current', 'true'); else t.removeAttribute('aria-current');
    }
  }

  function drawBook(all) {
    const book = bookOf(all);
    const html = book.used.map((x) => pageHtml(x, book)).join('');
    if (drawnPages !== html) { drawnPages = html; $('bookPages').innerHTML = html; }
    bookAt = landOn(bookAt || book.used[0], book.used);
    drawThumbs(book);
    spy();
  }

  // Where a page sits once jumped to: just under the top of the screen, like the index.
  const topGap = () => parseFloat(getComputedStyle($('thumbs')).top) || 10;

  // As the list scrolls, the index marks the letter whose page is at the top of the screen,
  // or the last one once the end of the list is reached.
  function spy() {
    if (Date.now() < holdSpy || openRecipe !== null || $('recipeBook').hidden || $('recipesHome').hidden || !$('v-recipes').classList.contains('on')) return;
    const pages = $('bookPages').children;
    if (!pages.length) return;
    let at = pages[0].dataset.letter;
    // The line a section has to pass to count. Over the last screen of scrolling it slides down
    // to the bottom, so the short sections at the end, which never reach the top, still get
    // their turn, one after another.
    const top = topGap() + 60;
    const bottom = innerHeight - document.querySelector('.tabs').offsetHeight - 24;
    const left = document.documentElement.scrollHeight - innerHeight - scrollY;
    const tail = innerHeight * 0.8;
    const line = left < tail ? top + (bottom - top) * (1 - Math.max(0, left) / tail) : top;
    for (const p of pages) {
      if (p.getBoundingClientRect().top > line) break;
      at = p.dataset.letter;
    }
    if (at !== bookAt) { bookAt = at; markThumb(); }
  }

  function jumpTo(x, smooth) {
    const book = bookOf(recipes());
    if (!book.used.length) return;
    x = landOn(x, book.used);
    const el = document.getElementById(pageId(x));
    if (!el) return;
    bookAt = x;
    markThumb();
    const glide = smooth && !calm();
    holdSpy = Date.now() + (glide ? 900 : 150);
    window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + scrollY - topGap()), behavior: glide ? 'smooth' : 'auto' });
    $('bookSays').textContent = `${letterName(x)}, ${countWords(book.by[x].length)}`;
  }

  // The thumb index: tap a letter to glide to its page, or drag along it with a bubble
  // showing the letter and the list follows the finger. An empty letter goes to the next one.
  let scrub = null;
  let scrubMoved = false;
  function scrubTo(y) {
    const kids = [...$('thumbs').children];
    if (!kids.length) return;
    const el = kids.find((k) => y < k.getBoundingClientRect().bottom) || kids[kids.length - 1];
    const was = scrub;
    scrub = el.dataset.letter;
    const b = el.getBoundingClientRect();
    const bubble = $('thumbBubble');
    bubble.textContent = scrub;
    bubble.classList.toggle('dim', el.classList.contains('empty'));
    bubble.style.top = Math.round(b.top + b.height / 2 - 32) + 'px';
    bubble.style.left = Math.round(b.left - 76) + 'px';
    bubble.hidden = false;
    if (was !== null && was !== scrub) { scrubMoved = true; jumpTo(scrub, false); }
  }
  function endScrub(jump) {
    if (scrub === null) return;
    const x = scrub;
    scrub = null;
    $('thumbBubble').hidden = true;
    if (jump && !scrubMoved) jumpTo(x, true);
    scrubMoved = false;
  }

  /* Flip through: one ticket per recipe on a rail, swiped sideways, the one in the middle in
   * full and its neighbours a step back. A tap opens it; the spot is kept for coming back. */
  let drawnFlip = '';
  let flipSpot = false; // the deck is drawn but not yet scrolled to the kept recipe
  const flipList = () => {
    const q = $('findRecipe').value.toLowerCase().trim();
    return q ? recipes().filter((r) => r.title.toLowerCase().includes(q)) : recipes();
  };
  // Back on the deck (from a recipe, or another tab): the kept recipe in the middle again.
  function flipAgain() {
    if (ui.bookMode !== 'flip') return;
    flipSpot = true;
    drawFlip(flipList());
  }
  function flipCardHtml(r) {
    const sub = /\((.+?)\)/.test(r.title) ? r.title.match(/\((.+?)\)/)[1] : '';
    const names = [...new Set((r.ingredients || []).map((g) => g.item))];
    const shown = names.slice(0, 9);
    return `<button type="button" class="fcard" data-recipe="${r.id}" aria-label="${esc(r.title)}">`
      + `<span class="f-top"><span class="f-letter" aria-hidden="true">${letterOf(r.title)}</span>${r.veg ? LEAF : ''}${r.time ? `<span class="f-time">${esc(r.time)}</span>` : ''}</span>`
      + `<span class="f-title">${esc(L.shortTitle(r.title))}</span>${sub ? `<span class="f-sub">${esc(sub)}</span>` : ''}`
      + (shown.length ? `<span class="f-ings">${shown.map(esc).join(' · ')}${names.length > shown.length ? ` <span class="f-more">+${names.length - shown.length}</span>` : ''}</span>` : '')
      + `<span class="f-foot">${names.length ? plural(names.length, 'ingredient', 'ingredients') : ''}${names.length && r.steps.length ? ' · ' : ''}${r.steps.length ? plural(r.steps.length, 'step', 'steps') : ''}</span>`
      + '</button>';
  }
  function drawFlip(list) {
    const html = list.map(flipCardHtml).join('');
    if (drawnFlip !== html) { drawnFlip = html; $('flipDeck').innerHTML = html || '<p class="empty-note">No recipes match.</p>'; flipSpot = true; }
    if (flipSpot && !$('recipeFlip').hidden && !$('recipesHome').hidden && $('v-recipes').classList.contains('on')) {
      flipSpot = false;
      const cards = [...$('flipDeck').children];
      const at = Math.max(0, cards.findIndex((c) => c.dataset.recipe === ui.flipAt));
      if (cards[at]) $('flipDeck').scrollLeft = cards[at].offsetLeft - ($('flipDeck').clientWidth - cards[at].offsetWidth) / 2;
    }
    flipMark();
  }
  // The card nearest the middle is the one on show.
  function flipMark() {
    const deck = $('flipDeck');
    const cards = [...deck.querySelectorAll('.fcard')];
    if (!cards.length) { $('flipAt').textContent = ''; return; }
    const mid = deck.scrollLeft + deck.clientWidth / 2;
    let at = 0;
    cards.forEach((c, i) => { if (Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid) < Math.abs(cards[at].offsetLeft + cards[at].offsetWidth / 2 - mid)) at = i; });
    cards.forEach((c, i) => c.classList.toggle('on', i === at));
    $('flipAt').textContent = `${at + 1} / ${cards.length}`;
    if (ui.flipAt !== cards[at].dataset.recipe) { ui.flipAt = cards[at].dataset.recipe; saveUi(); }
  }
  function flipBy(by) {
    const deck = $('flipDeck');
    const cards = [...deck.querySelectorAll('.fcard')];
    const at = cards.findIndex((c) => c.classList.contains('on'));
    const to = cards[Math.min(cards.length - 1, Math.max(0, at + by))];
    if (to) deck.scrollTo({ left: to.offsetLeft - (deck.clientWidth - to.offsetWidth) / 2, behavior: calm() ? 'auto' : 'smooth' });
  }

  function renderRecipes() {
    const all = recipes();
    $('recipeCount').textContent = all.length ? plural(all.length, 'recipe', 'recipes') : 'Your cookbook';
    const q = $('findRecipe').value.toLowerCase().trim();
    const flip = ui.bookMode === 'flip' && all.length > 0;
    for (const b of $('bookMode').children) b.setAttribute('aria-checked', String(b.dataset.mode === (flip ? 'flip' : 'list')));
    $('recipeFlip').hidden = !flip;
    const searching = !flip && (!!q || !all.length);
    $('recipeBook').hidden = searching || flip;
    $('recipeFound').hidden = !searching;
    if (flip) {
      endScrub(false);
      $('recipeFound').innerHTML = '';
      drawFlip(flipList());
    } else if (searching) {
      endScrub(false);
      const hits = all.filter((r) => r.title.toLowerCase().includes(q));
      $('recipeFound').innerHTML = hits.length
        ? `<div class="idx"><p class="label found-n">${plural(hits.length, 'match', 'matches')}</p><div class="card">${hits.map(entryHtml).join('')}</div></div>`
        : `<p class="empty-note">${all.length ? 'No recipes match.' : notYet() ? esc(waitNote()) : 'No recipes yet. Tap + to add one.'}</p>`;
    } else {
      $('recipeFound').innerHTML = '';
      drawBook(all);
    }

    if (openRecipe !== null) {
      const r = recipe(openRecipe);
      if (!r) { openRecipe = null; if (editing === undefined) recipeScreen('home'); return; }
      renderRecipeView(r);
    }
  }

  // Each section ("For the marinade") under its own small heading, in the order written.
  const ingsHtml = (r, factor) => L.ingredientGroups(r.ingredients).map((sec) => (sec.group ? `<h3 class="ing-sub">${esc(sec.group)}</h3>` : '')
    + '<ul class="ings">' + sec.items.map((g) => `<li><span class="q">${esc(L.amountText(L.scale(g.qty, factor), g.unit))}</span><span>${esc(g.item)}</span></li>`).join('') + '</ul>').join('');

  /* The recipe on the counter: tap an ingredient once it is out, tap a step to keep your place;
   * amounts show inside the steps where they are used, and a time in a step is a timer. These
   * marks are for this visit only. */
  const ingOut = new Map(); // recipe id -> Set of ingredient indexes that are out
  const stepAt = new Map(); // recipe id -> the step being cooked
  let justOut = -1; // the ingredient just tapped: its line draws through once
  const timers = new Map(); // 'recipe:step:part' -> { end, secs, done }
  let timerTick = 0;
  const clock = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  function timerText(key, label) {
    const t = timers.get(key);
    if (!t) return label;
    if (t.done) return '0:00';
    return clock(Math.max(0, Math.ceil((t.end - Date.now()) / 1000)));
  }
  // Every timer pill on screen shows its own time; in Cook the soonest running one is also pinned
  // to the top bar, so it stays in sight while you swipe on through the steps.
  function paintTimers() {
    for (const b of document.querySelectorAll('[data-tmr]')) {
      const t = timers.get(b.dataset.tmr);
      b.querySelector('.tmr-t').textContent = timerText(b.dataset.tmr, b.dataset.label);
      b.classList.toggle('run', !!t && !t.done);
      b.classList.toggle('up', !!t && t.done);
    }
    const pin = $('cookClock');
    if (!pin) return;
    const soon = [...timers.entries()].filter(([, t]) => !t.done).sort((a, b) => a[1].end - b[1].end)[0];
    pin.hidden = !soon;
    if (soon) pin.innerHTML = `${PLAY}${clock(Math.max(0, Math.ceil((soon[1].end - Date.now()) / 1000)))}`;
  }
  function runTimers() {
    clearInterval(timerTick);
    if (![...timers.values()].some((t) => !t.done)) return;
    timerTick = setInterval(() => {
      for (const [, t] of timers) {
        if (t.done) continue;
        if (Date.now() >= t.end) {
          t.done = true;
          if (navigator.vibrate) navigator.vibrate([200, 120, 200]);
          toast(`${t.label} is up.`);
        }
      }
      paintTimers();
      if (![...timers.values()].some((t) => !t.done)) clearInterval(timerTick);
    }, 250);
  }
  // A tap starts a timer; a second tap on a running one stops it.
  function toggleTimer(b) {
    const t = timers.get(b.dataset.tmr);
    if (t && !t.done) timers.delete(b.dataset.tmr);
    else timers.set(b.dataset.tmr, { end: Date.now() + Number(b.dataset.secs) * 1000, secs: Number(b.dataset.secs), label: b.dataset.label, done: false });
    paintTimers();
    runTimers();
  }
  const PLAY = kitSvg('play', 12);
  function stepHtml(r, s, i, factor, at) {
    // A step is pressed like a button (tap, Enter or Space); the one you are on is the current step.
    return `<li class="${i === at ? 'at' : i < at ? 'past' : ''}" data-step="${i}" role="button" tabindex="0"${i === at ? ' aria-current="step"' : ''}><span class="n">${i + 1}</span><span>${partsHtml(r, s, i, factor)}</span></li>`;
  }
  function partsHtml(r, s, i, factor) {
    return L.stepParts(s, r.ingredients, factor).map((p, j) => {
      if (p.amt) return `<b class="amt">${esc(p.amt)}</b>`;
      if (p.timer) {
        const key = r.id + ':' + i + ':' + j;
        const t = timers.get(key);
        return `<button type="button" class="tmr${t && !t.done ? ' run' : ''}${t && t.done ? ' up' : ''}" data-tmr="${key}" data-secs="${p.secs}" data-label="${esc(p.timer)}" aria-label="Timer ${esc(p.timer)}">${PLAY}<span class="tmr-t">${esc(timerText(key, p.timer))}</span></button>`;
      }
      return esc(p.text);
    }).join('');
  }
  // Ingredients you can tap off, in their sections; the cook screen keeps the plain list.
  function ingsTapHtml(r, factor) {
    const out = ingOut.get(r.id) || new Set();
    let i = 0;
    return L.ingredientGroups(r.ingredients).map((sec) => (sec.group ? `<h3 class="ing-sub">${esc(sec.group)}</h3>` : '')
      + '<ul class="ings ings-tap">' + sec.items.map((g) => {
        const k = r.ingredients.indexOf(g) >= 0 ? r.ingredients.indexOf(g) : i;
        i++;
        const on = out.has(k);
        return `<li><button type="button" data-ing="${k}" aria-pressed="${on}"><span class="q">${esc(L.amountText(L.scale(g.qty, factor), g.unit))}</span><span><span class="ttl${on ? ' struck' + (justOut === k ? ' draw' : '') : ''}">${esc(g.item)}</span></span></button></li>`;
      }).join('') + '</ul>').join('');
  }
  const PERSON = kitSvg('user', 16);
  const CLOCK = kitSvg('clock', 16);
  let srvWas = 0;

  function renderRecipeView(r) {
    const n = openServings || r.servings;
    const factor = n / r.servings;
    const ings = ingsTapHtml(r, factor);
    const at = stepAt.has(r.id) ? stepAt.get(r.id) : -1;
    const steps = r.steps.map((s, i) => stepHtml(r, s, i, factor, at)).join('');
    const fd = dayRecipeOpen() ? fromDay : null;
    const srvTick = srvWas && srvWas !== n ? ` tick${flip % 2 ? '' : '2'}` : '';
    if (srvTick) flip++;
    srvWas = n;
    // From the week the meal is already planned: Change takes Plan it's place.
    const icons = (fd ? '' : '<button type="button" class="round" data-planit aria-label="Plan it">' + kitSvg('calendar', 20) + '</button>')
      + '<button type="button" class="round" data-edit aria-label="Edit">' + kitSvg('edit', 20) + '</button>';
    $('recipeView').innerHTML = '<div class="detail">'
      + (fd
        ? `<div class="day-bar"><button type="button" class="round" data-back aria-label="Back to the week"><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-chev-l"/></svg></button><span class="day-bar-what">${esc(L.dayName(L.dateOfDayId(fd.day)))}'s ${fd.meal}</span><button type="button" class="btn btn-line btn-mid" data-change>Change</button>${icons}</div>`
        : `<div class="day-bar"><button type="button" class="round" data-back aria-label="Back to recipes"><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-chev-l"/></svg></button><span class="grow"></span>${icons}</div>`)
      + '<div class="rcard">'
      + (r.veg ? VEG : '')
      // The name in big letters; what is in its brackets ("Peruvian Beef Stir-Fry") under it.
      + `<h1>${esc(L.shortTitle(r.title))}</h1>${/\((.+?)\)/.test(r.title) ? `<p class="h1-sub">${esc(r.title.match(/\((.+?)\)/)[1])}</p>` : ''}`
      + `<div class="rmeta-row"><div class="stepper"><button type="button" data-rsrv="-1" aria-label="Fewer servings">${kitSvg('minus', 18)}</button><span class="srv" aria-label="${plural(n, 'serving', 'servings')}">${PERSON}<span class="num"><span class="${srvTick}">${n}</span></span></span><button type="button" data-rsrv="1" aria-label="More servings">${kitSvg('plus', 18)}</button></div>${r.time ? `<span class="rtime">${CLOCK}${esc(r.time)}</span>` : ''}</div>`
      + (ings ? `<span class="label">Ingredients</span>${ings}` : '')
      + (steps ? `<span class="label">Method</span><ol class="steps steps-tap">${steps}</ol>` : '')
      + (r.notes ? `<span class="label">Notes</span><p class="notes">${esc(r.notes)}</p>` : '')
      + '</div>'
      + (r.steps.length ? `<button type="button" class="btn btn-red cook-cta" data-cook>${kitSvg('play', 16)}Cook</button>` : '')
      + (confirmDelete
        ? `<div class="confirm" role="alert"><span>Delete ${esc(r.title)} for good? Days it is planned on keep its name.</span><div class="actions"><button type="button" class="btn btn-red grow" data-delyes>Delete</button><button type="button" class="btn btn-line" data-delno>Keep it</button></div></div>`
        : '<button type="button" class="link-red" data-del>Delete this recipe</button>')
      + '</div>';
  }

  /* ---------- Cook ---------- */
  // The recipe at arm's length: what to get out first, then one step per screen, swiped up.
  // The screen stays awake while it is open (where the browser allows it).
  let cookOpener = null;
  let cookServings = '';
  let wake = null;
  async function keepAwake(on) {
    try {
      if (on && 'wakeLock' in navigator) wake = await navigator.wakeLock.request('screen');
      else if (!on && wake) { await wake.release(); wake = null; }
    } catch (err) { wake = null; }
  }
  let cookOut = 0;
  function openCook(r, n) {
    const steps = r.steps;
    const factor = n / r.servings;
    const next = (i) => (i < steps.length ? `<p class="cook-next">Next: ${i + 1}. ${esc(steps[i].length > 70 ? steps[i].slice(0, 68).trim() + '…' : steps[i])}</p>` : '');
    clearTimeout(cookOut);
    $('cook').classList.remove('closing');
    // Amounts and timers as on the recipe; a timer started there is still running here.
    $('cook').innerHTML = '<div class="cook-top">'
      + `<button type="button" class="round" data-cookx aria-label="Close"><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-close"/></svg></button><span class="cook-title" id="cookTitle">${esc(L.shortTitle(r.title))}</span>`
      + '<span class="cook-clock" id="cookClock" aria-live="off" hidden></span><span class="cook-at" id="cookAt"></span></div>'
      + '<div class="cook-pages" id="cookPages">'
      + `<section class="cook-page"><span class="label">Get ready</span>${ingsHtml(r, factor) || '<p class="cook-text">No ingredients written down.</p>'}${next(0)}</section>`
      + steps.map((t, i) => `<section class="cook-page"><span class="cook-n" aria-hidden="true">${i + 1}</span><p class="cook-text"><span class="sr">Step ${i + 1} of ${steps.length}: </span>${partsHtml(r, t, i, factor)}</p>`
        + (i === steps.length - 1 ? '<button type="button" class="btn btn-ink cook-done" data-cookx>Done</button>' : next(i + 1)) + '</section>').join('')
      + '</div>';
    cookOpener = document.activeElement;
    Views.view('cook');
    cookServings = plural(n, 'serving', 'servings');
    $('cookAt').textContent = cookServings;
    $('cook').hidden = false;
    $('cook').focus({ preventScroll: true });
    keepAwake(true);
    paintTimers();
    runTimers();
  }
  function closeCook() {
    if ($('cook').hidden || $('cook').classList.contains('closing')) return;
    keepAwake(false);
    cookOut = leave($('cook'), () => { $('cook').hidden = true; $('cook').innerHTML = ''; });
    if (cookOpener && document.contains(cookOpener)) cookOpener.focus({ preventScroll: true });
  }
  function cookSpot() {
    const box = $('cookPages');
    if (!box) return;
    let at = 0;
    [...box.children].forEach((p, i) => { if (p.offsetTop - box.offsetTop <= box.scrollTop + 20) at = i; });
    const total = box.children.length - 1;
    $('cookAt').textContent = at ? `Step ${at} of ${total}` : cookServings;
  }

  function showRecipe(id) {
    openRecipe = id;
    openServings = 0;
    srvWas = 0;
    confirmDelete = false;
    renderRecipes();
    recipeScreen('view');
  }

  function recipeViewAction(e) {
    const r = recipe(openRecipe);
    if (!r) return;
    if (e.target.closest('[data-back]')) {
      // The recipe folds back into the ticket it came from: a day on the rail, a flip ticket or a list row.
      const card = recipeCard();
      if (dayRecipeOpen()) {
        const day = fromDay.day;
        morph(card, () => { if (canMorph()) quietRail = true; backToWeek(); }, () => document.querySelector(`.day[data-day="${day}"]`));
      } else {
        const id = r.id;
        morph(card, () => { openRecipe = null; recipeScreen('home'); },
          () => (ui.bookMode === 'flip' ? document.querySelector(`.fcard[data-recipe="${id}"]`) : document.querySelector(`#recipesHome .entry[data-recipe="${id}"]`)));
      }
      return;
    }
    if (e.target.closest('[data-change]') && dayRecipeOpen()) {
      const { day, meal } = fromDay;
      backToWeek();
      openDaySheet(day, meal);
      return;
    }
    const s = e.target.closest('[data-rsrv]');
    if (s) {
      openServings = Math.min(50, Math.max(1, (openServings || r.servings) + Number(s.dataset.rsrv)));
      renderRecipeView(r);
      return;
    }
    const tm = e.target.closest('[data-tmr]');
    if (tm) { toggleTimer(tm); return; }
    const ing = e.target.closest('[data-ing]');
    if (ing) {
      const k = Number(ing.dataset.ing);
      const out = ingOut.get(r.id) || new Set();
      if (out.has(k)) out.delete(k); else { out.add(k); justOut = k; }
      ingOut.set(r.id, out);
      renderRecipeView(r);
      justOut = -1;
      return;
    }
    const step = e.target.closest('[data-step]');
    if (step) { markStep(r, Number(step.dataset.step), false); return; }
    if (e.target.closest('[data-cook]')) { openCook(r, openServings || r.servings); return; }
    if (e.target.closest('[data-planit]')) { openPlanSheet(r.id, openServings); return; }
    if (e.target.closest('[data-edit]')) { openForm(r.id); return; }
    if (e.target.closest('[data-del]')) { confirmDelete = true; renderRecipeView(r); return; }
    if (e.target.closest('[data-delno]')) { confirmDelete = false; renderRecipeView(r); return; }
    if (e.target.closest('[data-delyes]')) deleteRecipe(r);
  }

  // Mark a step as the one you are on (again: unmark it). From the keyboard, focus stays on it.
  function markStep(r, i, refocus) {
    stepAt.set(r.id, stepAt.get(r.id) === i ? -1 : i);
    renderRecipeView(r);
    if (refocus) {
      const li = $('recipeView').querySelector(`li[data-step="${i}"]`);
      if (li) li.focus({ preventScroll: true });
    }
  }

  function deleteRecipe(r) {
    // Days it is planned on keep its name as text, so the week still reads right.
    const ops = [];
    const prevDays = []; // as they were, for Undo
    for (const d of Object.values(db)) {
      if (d.type === 'day' && d.kind === 'recipe' && d.recipeId === r.id) {
        prevDays.push(d);
        ops.push(upsertOp('day', { id: d.id, kind: 'text', recipeId: null, text: r.title.slice(0, 200), servings: d.servings || null }));
      }
    }
    ops.push(deleteOp('recipe', r.id));
    openRecipe = null;
    confirmDelete = false;
    enqueue(ops);
    recipeScreen('home');
    // Undo puts the recipe and its days back with fresh stamps, which beat the delete on the Worker.
    toast(`Deleted ${r.title}.`, () => enqueue([upsertOp('recipe', r), ...prevDays.map((d) => upsertOp('day', d))]));
  }

  /* ---------- Recipe form ---------- */
  function ingRow(g) {
    const row = document.createElement('div');
    row.className = 'ing';
    const n = $('fIngredients').querySelectorAll('.ing').length + 1;
    row.innerHTML = `<input class="i-qty" inputmode="decimal" placeholder="2" aria-label="Amount, row ${n}">`
      + `<input class="i-unit" list="units" placeholder="g" maxlength="20" aria-label="Unit, row ${n}" autocapitalize="off">`
      + `<input class="i-item" placeholder="Item" maxlength="120" aria-label="Item, row ${n}">`
      + `<button type="button" class="ing-del" aria-label="Remove row ${n}"><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-close"/></svg></button>`
      + `<select class="i-aisle" aria-label="Aisle, row ${n}">${L.AISLES.map(([k, name]) => `<option value="${k}">${esc(name)}</option>`).join('')}</select>`;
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
    $('formLabel').textContent = draft ? 'Not saved' : r ? 'Edit' : 'New recipe';
    $('formTitle').textContent = r && r.title ? r.title : 'Add a recipe';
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
    if (back && recipe(back)) showRecipe(back);
    else { openRecipe = null; recipeScreen('home'); }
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
    $('dSize').textContent = s.size + '″';
    $('dCount').textContent = s.count;
    for (const b of document.querySelectorAll('[data-thick]')) b.setAttribute('aria-checked', String(b.dataset.thick === s.thickness));
    $('dGf').checked = !!s.gf;
    $('dBall').textContent = L.ballGrams(d.ball) + ' g';
    $('dFlour').textContent = L.grams(d.flour) + ' g';
    $('dRows').innerHTML = d.rows.map((r) => {
      if (r.key === 'flour') return `<li class="drow"><span>${esc(r.label)}</span><b>${L.grams(r.grams)} g</b><span class="pct fixed">100%</span></li>`;
      const tweaked = Math.abs(r.pct - r.base) > 1e-9;
      let html = `<li class="drow"><span>${esc(r.label)}</span><b>${L.grams(r.grams)} g</b><button type="button" class="pct${tweaked ? ' tweaked' : ''}" data-tweak="${r.key}" aria-expanded="${tweakOpen === r.key}" aria-label="${esc(r.label)}: ${L.pctText(r.pct)}. Change">${L.pctText(r.pct)}</button></li>`;
      if (tweakOpen === r.key) {
        html += `<li class="tweak"><span>Baker's percentage</span><div class="stepper"><button type="button" data-tw="-1" aria-label="Less">${kitSvg('minus', 18)}</button><span>${L.pctText(r.pct)}</span><button type="button" data-tw="1" aria-label="More">${kitSvg('plus', 18)}</button></div>`
          + (tweaked ? `<button type="button" class="quiet" data-twreset>Back to ${L.pctText(r.base)}</button>` : '<span></span>') + '</li>';
      }
      return html;
    }).join('');
    const t = today();
    const plan = L.pizzaPlan(s.night, s.gf, t);
    $('nTitle').textContent = plan.title;
    $('nBody').textContent = plan.body;
    if (document.activeElement !== $('nDate')) $('nDate').value = s.night || '';
    const usable = !!s.night && s.night >= t;
    $('nWeek').disabled = !usable;
    $('nShop').disabled = !usable;
    $('bakeNote').textContent = L.bakeNote(s.thickness);
    renderToppings(s);
    $('dSteps').innerHTML = (s.gf ? L.STEPS_GF : L.STEPS_NY).map((x, i) => `<li><span class="n">${i + 1}</span><span>${esc(x)}</span></li>`).join('');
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
    const tk = e.target.closest('[data-topk]');
    if (tk) { if (tk.dataset.topk !== topKind()) { ui.topKind = tk.dataset.topk; saveUi(); renderDough(); } return; }
    const dt = e.target.closest('[data-deltop]');
    if (dt) { removeTopping(Number(dt.dataset.deltop)); return; }
    if (e.target.closest('[data-twreset]') && tweakOpen) {
      const tweaks = Object.assign({}, s.tweaks);
      delete tweaks[tweakOpen];
      setDough({ tweaks });
    }
  }

  // Toppings: one list for pizza nights and one for flammkuchen, on the shopping list every such night.
  const topKind = () => (L.TOPPING_NIGHTS.includes(ui.topKind) ? ui.topKind : 'pizza');
  const toppingsOf = (s) => Object.assign({ pizza: [], flammkuchen: [] }, s.toppings || {});
  function renderToppings(s) {
    const k = topKind();
    for (const b of document.querySelectorAll('[data-topk]')) b.setAttribute('aria-checked', String(b.dataset.topk === k));
    $('topNote').textContent = k === 'pizza' ? 'On the shopping list every pizza night.' : 'On the shopping list every night with Flammkuchen in the week.';
    $('topInput').placeholder = k === 'pizza' ? '250 g mozzarella' : '200 g crème fraîche';
    const list = toppingsOf(s)[k];
    $('topList').innerHTML = list.length
      ? list.map((g, i) => `<div class="trow"><span class="tname">${esc(g.item)}</span><span class="tqty">${esc(L.amountText(g.qty, g.unit))}</span><button type="button" class="sdel" data-deltop="${i}" aria-label="Remove ${esc(g.item)}"><svg width="20" height="20" class="ico" aria-hidden="true"><use href="#i-close"/></svg></button></div>`).join('')
      : `<p class="empty-note top-empty">${notYet() ? esc(waitNote()) : 'No toppings yet.'}</p>`;
  }
  function addTopping(e) {
    e.preventDefault();
    const input = $('topInput');
    const p = L.parseItemLine(input.value);
    if (!p.item) return;
    const item = (p.item.charAt(0).toUpperCase() + p.item.slice(1)).slice(0, 120);
    const k = topKind();
    const all = toppingsOf(dough());
    if (all[k].length >= 30) { toast('That is 30 toppings, the most a list can hold.'); return; }
    const qty = p.qty === null ? null : Math.round(p.qty * 1000) / 1000;
    // The Worker refuses the whole dough record over one such amount (0.0004 rounds to 0).
    if (!L.qtyOk(qty)) { toast('The amount must be from 0.001 to 100000.'); return; }
    setDough({ toppings: Object.assign({}, all, { [k]: all[k].concat([{ qty, unit: p.unit.slice(0, 20), item, aisle: L.guessAisle(item) }]) }) });
    input.value = '';
    input.focus();
  }
  function removeTopping(i) {
    const k = topKind();
    const all = toppingsOf(dough());
    const g = all[k][i];
    if (!g) return;
    const before = all[k];
    setDough({ toppings: Object.assign({}, all, { [k]: before.filter((_, j) => j !== i) }) });
    toast(`Removed ${g.item}.`, () => setDough({ toppings: Object.assign({}, toppingsOf(dough()), { [k]: before }) }));
  }

  function addNightToWeek() {
    const s = dough();
    if (!s.night) return;
    planFor(L.dayIdOf(s.night), L.PEOPLE, 'dinner', { kind: 'pizza', servings: s.count }, `Pizza night is on ${L.longDate(s.night)}.`);
  }

  function addNightToShopping() {
    const s = dough();
    if (!s.night) return;
    const d = L.doughCalc(s);
    const week = L.isoWeek(s.night).week;
    const want = [
      { text: s.gf ? 'Gluten free flour' : 'Bread flour', qty: L.grams(d.flour) + ' g' },
      { text: 'Active dry yeast', qty: L.grams(d.rows.find((r) => r.key === 'yeast').grams) + ' g' },
    ];
    const extras = Object.values(db).filter((x) => x.type === 'extra' && x.week === week);
    const ops = want.map((w) => {
      const same = extras.find((x) => x.text.toLowerCase() === w.text.toLowerCase());
      return upsertOp('extra', { id: same ? same.id : newId(), week, text: w.text, qty: w.qty, aisle: 'baking' });
    });
    enqueue(ops);
    toast(`Flour and yeast are on the list for week ${weekNum(week)}.`);
  }

  /* ---------- Toast ---------- */
  let toastTimer = 0;
  let undoFn = null;
  let toastOut = 0;
  function toast(text, undo) {
    $('toastText').textContent = text;
    undoFn = undo || null;
    $('toastUndo').hidden = !undo;
    clearTimeout(toastOut);
    $('toast').classList.remove('closing');
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, undo ? TOAST_MS + 1500 : TOAST_MS);
  }
  function hideToast() {
    undoFn = null;
    if ($('toast').hidden) return;
    toastOut = leave($('toast'), () => { $('toast').hidden = true; });
  }

  /* ---------- Render all ---------- */
  function renderAll() {
    renderTabs();
    renderWeek();
    renderShop();
    renderRecipes();
    renderDough();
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
  async function ask(url, init) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), NET_MS);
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

  // Before each had a plan, a day was one dinner for both ('<week>:<day>'). Give each of
  // them that dinner, unless they already planned their own, and remove the old record.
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
      const n = st.queue.length;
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
    return sheetHead(plural(st.refused.length, 'change', 'changes'), 'Not saved')
      + st.refused.map((o) => `<div class="confirm"><span><b>${esc(refusedWhat(o))}</b><br>${esc(refusedWhy(o))}</span><div class="actions">`
        + (canReopen(o)
          ? `<button type="button" class="btn btn-red grow" data-ropen="${esc(refusedId(o))}">Open it</button><button type="button" class="btn btn-line" data-rdrop="${esc(refusedId(o))}">Discard</button>`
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
      setTab('recipes');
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
    if (tabBtn) { setTab(tabBtn.dataset.tab); return; }
  });
  // A new week comes in from the side it lies on; the shopping list follows the same week.
  const goWeek = (by) => {
    const to = by ? weekOffset + by : 0;
    if (to === weekOffset) return;
    railFrom = to > weekOffset ? 'r' : 'l';
    weekOffset = to;
    shopTicket = '';
    renderWeek();
    renderShop();
  };
  /* A link straight onto one week's Week view (Morning's Sunday "plan next week" card):
   * #week=2026-W50 (or next), and &p=paul or &p=olivia for whose plan. It is read on load and when
   * the hash changes, then taken off the address, so a reload or Add to Home Screen opens as usual.
   * The ?c= and ?p= in the address work as before. */
  function linkedWeek() {
    if (!location.hash) return null;
    const h = new URLSearchParams(location.hash.slice(1));
    if (!h.has('week')) return null;
    history.replaceState(null, '', location.pathname + location.search);
    const by = L.linkWeekOffset(h.get('week'), today());
    return by === null ? null : { by, who: L.PEOPLE.includes(h.get('p')) ? h.get('p') : null };
  }
  window.addEventListener('hashchange', () => {
    const go = linkedWeek();
    if (!go) return;
    if (sheet) closeSheet();
    if (!$('cook').hidden) closeCook();
    if (go.who && go.who !== ui.who) { ui.who = go.who; saveUi(); }
    if (go.by !== weekOffset) { railFrom = go.by > weekOffset ? 'r' : 'l'; weekOffset = go.by; shopTicket = ''; }
    if (ui.tab !== 'week') setTab('week'); else renderWeek();
    renderShop();
  });
  $('prevWeek').addEventListener('click', () => goWeek(-1));
  $('nextWeek').addEventListener('click', () => goWeek(1));
  $('thisWeek').addEventListener('click', () => goWeek(0));
  $('shopPrev').addEventListener('click', () => goWeek(-1));
  $('shopNext').addEventListener('click', () => goWeek(1));
  $('whoSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-who]');
    if (!b || b.dataset.who === ui.who) return;
    railFrom = L.PEOPLE.indexOf(b.dataset.who) > L.PEOPLE.indexOf(ui.who) ? 'r' : 'l';
    ui.who = b.dataset.who;
    saveUi();
    renderWeek();
  });
  // A meal with a recipe opens the recipe; anything else opens the sheet to plan it.
  $('days').addEventListener('click', (e) => {
    if (e.target.closest('[data-goshop]')) { setTab('shop'); return; }
    const ck = e.target.closest('[data-cooked]');
    if (ck) {
      const id = ck.dataset.cooked;
      const on = !isCooked(id);
      justCooked = on ? id : '';
      put('tick', { id: cookedId(id), on });
      justCooked = '';
      return;
    }
    const b = e.target.closest('[data-day]');
    if (!b) return;
    const line = e.target.closest('[data-m]');
    const meal = line ? line.dataset.m : 'dinner';
    const rec = dayRec(L.mealId(b.dataset.day, ui.who, meal));
    if (rec && rec.kind === 'recipe' && recipe(rec.recipeId)) morph(b, () => openDayRecipe(b.dataset.day, meal, rec), recipeCard);
    else openDaySheet(b.dataset.day, meal);
  });

  $('sheet').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) { closeSheet(); return; }
    if (!sheet) return;
    if (sheet.kind === 'day') daySheetAction(e);
    else if (sheet.kind === 'plan') planSheetAction(e);
    else if (sheet.kind === 'refused') refusedSheetAction(e);
  });
  $('sheet').addEventListener('submit', (e) => {
    if (sheet && sheet.kind === 'day' && e.target.id === 'writeForm') daySheetWrite(e);
  });
  $('sheet').addEventListener('input', (e) => {
    if (e.target.id === 'pickFind' && sheet && sheet.kind === 'day') {
      const rec = dayRec(sheet.id);
      $('picks').innerHTML = pickListHtml(rec && rec.recipeId, e.target.value);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('cook').hidden) { e.preventDefault(); closeCook(); return; }
    if (e.key === 'Escape' && sheet) { e.preventDefault(); closeSheet(); }
  });
  $('cook').addEventListener('click', (e) => {
    if (e.target.closest('[data-cookx]')) { closeCook(); return; }
    const tm = e.target.closest('[data-tmr]');
    if (tm) toggleTimer(tm);
  });
  $('cook').addEventListener('scroll', cookSpot, true);
  // The lock lapses when the phone locks or the app goes to the background; take it again.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !$('cook').hidden) keepAwake(true); });

  $('addForm').addEventListener('submit', addExtra);
  $('addOpen').addEventListener('click', () => {
    const f = $('addForm');
    f.hidden = !f.hidden;
    $('addOpen').setAttribute('aria-expanded', String(!f.hidden));
    if (!f.hidden) $('addInput').focus();
  });
  $('shopPips').addEventListener('click', (e) => {
    const p = e.target.closest('[data-ticket]');
    if (!p) return;
    const keys = [...$('shopPips').children].map((b) => b.dataset.ticket);
    goTicket(p.dataset.ticket, keys.indexOf(p.dataset.ticket) > keys.indexOf(shopTicket) ? 'r' : 'l');
  });
  $('shopList').addEventListener('click', (e) => {
    const del = e.target.closest('[data-delx]');
    if (del) { removeExtra(del.dataset.delx); return; }
    const st1 = e.target.closest('[data-staple]');
    if (st1) { setStaple(st1.dataset.staple, st1.dataset.name, true); return; }
    const st0 = e.target.closest('[data-unstaple]');
    if (st0) { setStaple(st0.dataset.unstaple, st0.dataset.name, false); return; }
    const hv = e.target.closest('[data-have]');
    if (hv) { haveLine(hv.dataset.have, false); return; }
    const nd = e.target.closest('[data-need]');
    if (nd) { haveLine(nd.dataset.need, true); return; }
    const go = e.target.closest('[data-tgo]');
    if (go) { stepTicket(Number(go.dataset.tgo)); return; }
    if (e.target.closest('[data-untick]')) { untickAll(); return; }
    const t = e.target.closest('[data-tick]');
    if (t) tick(t.dataset.tick);
  });
  // A sideways swipe on the ticket walks to the next or the previous aisle.
  let swipe = null;
  $('shopList').addEventListener('pointerdown', (e) => { if (e.target.closest('#sticket')) swipe = { x: e.clientX, y: e.clientY }; });
  $('shopList').addEventListener('pointerup', (e) => {
    if (!swipe) return;
    const dx = e.clientX - swipe.x;
    const dy = e.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 40) stepTicket(dx < 0 ? 1 : -1);
  });
  $('shopList').addEventListener('pointercancel', () => { swipe = null; });

  $('findRecipe').addEventListener('input', renderRecipes);
  $('bookMode').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b || b.dataset.mode === (ui.bookMode || 'list')) return;
    ui.bookMode = b.dataset.mode;
    saveUi();
    flipSpot = true;
    renderRecipes();
    flipAgain();
  });
  // A card at the side comes to the middle; the one in the middle opens.
  $('flipDeck').addEventListener('click', (e) => {
    const c = e.target.closest('.fcard');
    if (!c) return;
    if (c.classList.contains('on')) { morph(c, () => showRecipe(c.dataset.recipe), recipeCard); return; }
    const cards = [...$('flipDeck').querySelectorAll('.fcard')];
    flipBy(cards.indexOf(c) - cards.findIndex((x) => x.classList.contains('on')));
  });
  let flipping = false;
  $('flipDeck').addEventListener('scroll', () => {
    if (flipping) return;
    flipping = true;
    requestAnimationFrame(() => { flipping = false; flipMark(); });
  }, { passive: true });
  $('flipDeck').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); flipBy(e.key === 'ArrowRight' ? 1 : -1); }
  });
  $('recipeFlip').addEventListener('click', (e) => {
    const b = e.target.closest('[data-flip]');
    if (b) flipBy(Number(b.dataset.flip));
  });
  for (const id of ['bookPages', 'recipeFound']) {
    $(id).addEventListener('click', (e) => {
      const b = e.target.closest('[data-recipe]');
      if (b) morph(b, () => showRecipe(b.dataset.recipe), recipeCard);
    });
  }
  let spying = false;
  window.addEventListener('scroll', () => {
    if (spying) return;
    spying = true;
    requestAnimationFrame(() => { spying = false; spy(); });
  }, { passive: true });
  const thumbs = $('thumbs');
  thumbs.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    e.preventDefault(); // no text selection or focus ring while dragging
    thumbs.setPointerCapture(e.pointerId);
    scrubMoved = false;
    scrubTo(e.clientY);
  });
  thumbs.addEventListener('pointermove', (e) => { if (scrub !== null) scrubTo(e.clientY); });
  thumbs.addEventListener('pointerup', () => endScrub(true));
  thumbs.addEventListener('pointercancel', () => endScrub(false));
  thumbs.addEventListener('click', (e) => { // the keyboard; a tap has already jumped on pointerup
    const b = e.target.closest('button[data-letter]');
    if (b && e.detail === 0) jumpTo(b.dataset.letter, true);
  });
  $('recipeView').addEventListener('click', recipeViewAction);
  // Enter or Space on a step (not on a timer inside it, which is its own button).
  $('recipeView').addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.matches('li[data-step]')) return;
    e.preventDefault();
    const r = recipe(openRecipe);
    if (r) markStep(r, Number(e.target.dataset.step), true);
  });
  $('newRecipe').addEventListener('click', () => openForm(null));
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
  $('nDate').addEventListener('change', (e) => {
    const v = e.target.value;
    setDough({ night: /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null });
  });
  $('nWeek').addEventListener('click', addNightToWeek);
  $('nShop').addEventListener('click', addNightToShopping);
  $('topForm').addEventListener('submit', addTopping);

  $('toastUndo').addEventListener('click', () => { const f = undoFn; hideToast(); if (f) f(); });
  // Trouble sending: try again. Something refused: show it (trying again would change nothing).
  $('syncPill').addEventListener('click', () => {
    if (st.refused.length && net !== 'error') { openSheet({ kind: 'refused' }, refusedSheetHtml()); return; }
    flush();
    poll();
  });
  wide.addEventListener('change', renderTabs);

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

  // Opened from a link onto a week: the Week view of that week.
  const linked = linkedWeek();
  if (linked) {
    weekOffset = linked.by;
    ui.tab = 'week';
    if (linked.who) ui.who = linked.who;
    saveUi();
  }
  computeView();
  if (!splitOldDays()) renderAll();
  if (!navigator.onLine) setNet('offline');
  else if (st.refused.length) setNet('idle'); // kept from the last visit
  poll();
  if (st.queue.length) scheduleFlush(300);
  startPolling();

  /* A new version. The service worker serves one version per cache, and a new one waits
   * until a loaded page asks it to take over. The page asks at once, and reloads itself once
   * the new worker is in charge (controllerchange), but only when that cannot lose anything:
   * no recipe being written, read or cooked, no timer running, no sheet open, nothing typed
   * in a field, no Undo on offer. Otherwise it looks again each time the app is put away. */
  const atRest = () => editing === undefined && openRecipe === null && !sheet && $('cook').hidden && !undoFn
    && ![...timers.values()].some((t) => !t.done)
    && !['addInput', 'topInput', 'findRecipe'].some((id) => $(id).value.trim())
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
    // On the first visit the page is not yet controlled, so the service worker never saw
    // the Google Fonts requests. Hand it the URLs the page loaded, to keep them offline.
    Promise.all([navigator.serviceWorker.ready, document.fonts ? document.fonts.ready : null]).then(([reg]) => {
      const urls = performance.getEntriesByType('resource').map((e) => e.name)
        .filter((u) => /^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u));
      const sw = reg.active || navigator.serviceWorker.controller;
      if (sw && urls.length) sw.postMessage({ type: 'cache-fonts', urls });
    }).catch(() => {});
  }
})();
