/* The plates: every dish photographed on a plate. While you cook, its photo comes in piece by
 * piece, one piece per ingredient, sized by weight. A recipe without a photo gets a plate drawn
 * from its ingredients. One table and pure functions (the last ones return markup), no DOM.
 *
 *   PHOTOS   recipe id -> who took the picture, its licence and its page (the file is photos/<id>.webp)
 *   reveal   the pieces of a plate (centre 80,80, radius 80)
 *   usedAt   at which step each ingredient goes in; -1 when no step names it
 */
(function (root) {
  'use strict';

  const L = root.KitchenLogic;

  const PHOTOS = {
    t6727j4hn83v: { by: 'Steven Depolo', lic: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Fried_corn_patties_in_Arepa,_February_2008.jpg' },
    h4li1zikc82z: { by: 'stef yau', lic: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Homemade_buffalo_wings.jpg' },
    '1fsddtsq97sq': { by: 'Debbie Tingzon', lic: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Bulgogi_3.jpg' },
    jbladty502ky: { by: 'BlueSun2600', lic: 'CC BY-NC 2.0', page: 'https://www.flickr.com/photos/42432794@N00/4548622202' },
    kh6t94ml6wqj: { by: 'Guilhem Vellut from Paris, France', lic: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Spicy_Pork_Bulgogi,_L%27Arbre_de_Sel,_Montparnasse,_Paris_002.jpg' },
    fz8uhazmzp9m: { by: 'Ossewa', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Carne_Asada_at_Amerigos.jpg' },
    '2pwzmqngkny7': { by: 'Chiqap82', lic: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Fritada_ecuatoriana.jpg' },
    o0eu40krd0eq: { by: 'Dominic Lockyer', lic: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Chimichurri_Sauce_Recipe_(13294346123).jpg' },
    v6jnb92hv13u: { by: 'Jorge Gobbi from Buenos Aires, Argentina', lic: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Combinacion_lomo_saltado.jpg' },
    iz96bgmixbfb: { by: 'Pedro M. Martínez Corada - www.martinezcorada.es', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Colada-y-guagua.jpg' },
    hu8ndaen5k55: { by: 'lacides brochado sal…', lic: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:,_feliz_navidad.%5E_-_panoramio.jpg' },
    wnag0ybf0aw4: { by: 'Andy Li', lic: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Rotisserie_chicken_bought_from_Dieppe_Market_2026-05-09.jpg' },
    p959v722v8t8: { by: '국립국어원', lic: 'CC BY-SA 2.0 kr', page: 'https://commons.wikimedia.org/wiki/File:Dakjuk.jpg' },
    zh7j2be6mrwo: { by: 'Kevinmero', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Empanadas_de_viento_(gastronom%C3%ADa_Ecuatoriana).jpg' },
    dpjz5uda5aj4: { by: 'Dtarazona', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Salsa_criolla_1.JPG' },
    sd8f241fwr0f: { by: 'Brücke-Osteuropa', lic: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Els%C3%A4sser_Flammkuchen_in_Strasbourg_1.JPG' },
    l77hdz0ej9eb: { by: 'Choo Yut Shing from Singapore, Singapore', lic: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Fried_Chicken_Wings_(52769476180).jpg' },
    ew1gvkwnmux3: { by: 'jetalone from Higashi-Ginza, Tokyo', lic: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Gyudon_by_jetalone_in_Higashi-Ginza,_Tokyo.jpg' },
    husryosfs8uq: { by: 'Jason Zhang', lic: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:Hash_browns_on_white_plate.jpg' },
    hhww3av385a1: { by: 'Chiqap82', lic: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Hornado_ecuatoriano.jpg' },
    '55dfg2g7mtyl': { by: 'Luca Nebuloni from Milan, Italy', lic: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Huevos_Rancheros_(11494813583).jpg' },
    pufqwle6i4em: { by: 'KFoodaddict', lic: 'CC BY 2.0', page: 'https://www.flickr.com/photos/61056459@N05/10374957283' },
    '8mfqz2ttlnv6': { by: 'Fumikas Sagisavas', lic: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Chuncheon_sizzling_chicken_(Dakgalbi).jpg' },
    znmb9cvjpkq2: { by: 'A Healthier Michigan from Detroit, United States', lic: 'CC BY-SA 2.0', page: 'https://commons.wikimedia.org/wiki/File:Korean_Beef_Bulgogi_Rice_Bowl_(34817154336).jpg' },
    fexxgb9lxul3: { by: 'KFoodaddict', lic: 'CC BY 2.0', page: 'https://www.flickr.com/photos/61056459@N05/10374772054' },
    z96fh7dth143: { by: 'Sumeet Jain from San Francisco, USA', lic: 'CC BY-SA 2.0', page: 'https://commons.wikimedia.org/wiki/File:Macaroni_and_cheese_(2)_(cropped).jpg' },
    '1epodwb9oyjf': { by: 'Takeaway', lic: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:Mu_phalo.JPG' },
    '872wniw7l3h3': { by: 'Luz Da Silva', lic: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:Pabell%C3%B3n_criollo,_orgullo_Venezolano.jpg' },
    '852eq5gh9gs1': { by: 'Sandra Cupul', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Chuleta_de_Cerdo.jpg' },
    '8qo90pw96cdt': { by: 'Xaymacan', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Nicaraguan_gallo_pinto.jpg' },
    '6okw0gd8bgrh': { by: 'HaJunkiyada', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Liat_Portal_for_Foodie_Disorder_-_Grilled_chicken_with_majadra_and_vegetables.jpg' },
    '8v7bh17xkbc1': { by: 'LittleGun', lic: 'Public domain', page: 'https://commons.wikimedia.org/wiki/File:Moules_frites_wth_rose_and_pastis.JPG' },
    d83nlhc1v0qv: { by: 'Korea.net / Korean Culture and Information Service', lic: 'CC BY-SA 2.0', page: 'https://commons.wikimedia.org/wiki/File:Nakji-bokkeum,_Stir-Fried_Octopus.jpg' },
    '7fxxu8x1tok9': { by: 'David Adam Kess', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:(A_bagel_also_spelled_beigel,_is_a_bread_product_originating_in_the_Jewish_communities_of_Poland).jpg' },
    '851uia6ygybg': { by: 'WikiHes', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Lomo-saltado-perudelights.jpg' },
    eublcme6xh5f: { by: 'Deodora333', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:%D0%9E%D1%80%D0%B7%D0%BE_%D1%81%D0%BE_%D1%81%D0%BF%D0%B0%D0%BD%D0%B0%D1%9C_%D0%B8_%D1%84%D0%B5%D1%82%D0%B0.jpg' },
    qaovom4hqf6d: { by: 'Ocdp', lic: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Oyakodon_003.jpg' },
    x3cek6m2svne: { by: 'Shisma', lic: 'CC BY 4.0', page: 'https://commons.wikimedia.org/wiki/File:Pancake_stack_with_honey.jpg' },
    zmp1hnf7z2aa: { by: 'Horacio Cambeiro', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Plato_de_arroz_con_carne_molida_guisada_y_calabaza_hervida,_servido_en_mesa_casera.jpg' },
    vqq0c96gh6bm: { by: 'Kotivalo', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Pickled_red_onion_in_jar.jpg' },
    qyrjwfsyp63d: { by: 'No machine-readable author provided. Manuel González Olaechea assumed (based on copyright claims).', lic: 'CC BY 3.0', page: 'https://commons.wikimedia.org/wiki/File:Salsa_criolla.jpg' },
    '8on9z2khziow': { by: 'JONAVIAG', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:IMa20180428_162330.jpg' },
    qmep757gxeks: { by: 'Joy D. Ganaden', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Adobo_DSCF4391.jpg' },
    w1p5qv0veoch: { by: 'Horacio Cambeiro', lic: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:Whole_pickled_cucumbers_on_a_white_plate.jpg' },
    ersm31f4tzkg: { by: 'Juan Emilio Prades Bel', lic: 'CC BY 4.0', page: 'https://commons.wikimedia.org/wiki/File:%22Pollo_al_Ast%22_cocinado_en_un_asador_rotatorio_(Espa%C3%B1a).jpg' },
    vmtytl6eu3hy: { by: 'MiguelAlanCS', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Secodecarnefrejoles.jpg' },
    uu4g1xkc9spb: { by: 'Maryte Peralta', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Seco_de_Pollo.jpg' },
    xfo1mzz41l9a: { by: 'J. Miers - User: (WT-shared) Jtesla16 at wts wikivoyage', lic: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:Locro_de_papa.jpg' },
    kke4y5rsvs9s: { by: 'Judgefloro', lic: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:3133Campbell%27s_Chicken_Noodle_Soup_with_Chayote_and_Potatoes_05.jpg' },
    y3fwddh9k0hf: { by: 'Popo le Chien', lic: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Bucatini_allamatriciana.jpg' },
    vbtfy6o4lq49: { by: 'L.Kenzel', lic: 'CC BY 3.0', page: 'https://commons.wikimedia.org/wiki/File:Pasca.JPG' },
    radcqde5eyke: { by: 'Daderot', lic: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Skirt_steak_with_chimichurri_sauce,_scrambled_eggs,_potatoes,_and_a_salad_-_San_Francisco,_CA.jpg' },
    vlmm01eg85sa: { by: 'Jdvillalobos', lic: 'CC BY 3.0', page: 'https://commons.wikimedia.org/wiki/File:Patacones_-_Barranquilla.jpg' },
    '69y7nn3eqzay': { by: 'Acabashi', lic: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Banana,_ice_cream_and_toffee_sauce_on_waffle_at_The_Queen%27s_Head,_Boreham,_Essex,_England.jpg' },
    '4ax13j7xe5zk': { by: 'J.P.Lon', lic: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:WaterBiscuit-Trio.jpg' },
    pizza: { by: 'Missvain', lic: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Gabacool_Provisions_-_July_2024_-_Sarah_Stierch_02.jpg' },
  };

  /* ---------- What an ingredient looks like, and how much of it there is ---------- */
  const COLORS = [
    [/^\s*(sparkling |mineral |hot |warm |cold )*water|salt/, 'water'],
    [/egg/, 'yolk'],
    [/tomato|chili|red bell|madame|jalape|pepper flakes|paprika|hot sauce|frank/, 'tomato'],
    [/red onion|shallot/, 'redonion'],
    [/spring onion|green onion|green bell|cilantro|coriander|parsley|basil|spinach|dill|peas|celery|green chili|sage|herb|cucumber|komkommer|lemongrass/, 'green'],
    [/lime|avocado|plantain/, 'lime'],
    [/carrot|squash|orange|achiote|cheddar|pumpkin/, 'orange'],
    [/lemon|mustard|butter|corn|harina|cheese|parmesan|pecorino|gruy|emmental|pineapple/, 'butter'],
    [/beef|steak|bavette|riblappen|picanha/, 'beef'],
    [/pork|bacon|guanciale|spek|jeyuk|octopus/, 'pork'],
    [/chicken|turkey/, 'chicken'],
    [/mussel|fish/, 'mussel'],
    [/soy|marinade|cumin|pepper|vinegar|sugar|beer|lager|honey|sauce|peanut|spice|stock|cinnamon/, 'soy'],
    [/bean|lentil|frejol/, 'bean'],
    [/berr|passion|guava/, 'berry'],
    [/potato|pasta|spaghetti|macaroni|orzo|fideo|bread|tortilla|dough|semolina/, 'potato'],
    [/rice|flour|milk|cream|crème|feta|ricotta|mozzarella|garlic|yeast|starch/, 'rice'],
    [/onion/, 'onion'],
  ];
  const BY_AISLE = { produce: 'green', meat: 'chicken', dairy: 'rice', spices: 'soy', pasta: 'potato', tins: 'tomato' };
  const nameOf = (item) => String(item || '').split(/[,(]/)[0].trim();
  // The name of a food colour; app.css has it as --f-<name>.
  function colorOf(item, aisle) {
    const t = nameOf(item).toLowerCase();
    const hit = COLORS.find(([re]) => re.test(t));
    return hit ? hit[1] : BY_AISLE[aisle] || 'potato';
  }

  const EACH = [[/whole chicken/, 1300], [/egg/, 60], [/clove/, 5], [/spring onion|green onion/, 15], [/bay|sprig|cinnamon|leaf/, 2], [/chil|pepper/, 60], [/potato/, 150], [/plantain/, 220], [/onion|tomato|orange/, 110], [/lime|lemon|shallot/, 50]];
  const UNIT = { g: 1, ml: 1, kg: 1000, l: 1000, tbsp: 15, tsp: 5, clove: 5, cloves: 5 };
  function gramsOf(qty, unit, item) {
    if (qty == null) return 2;
    const u = UNIT[String(unit || '').toLowerCase()] || UNIT[L.normUnit(unit)];
    if (u) return qty * u;
    const each = EACH.find(([re]) => re.test(String(item).toLowerCase()));
    return qty * (each ? each[1] : 60);
  }

  /* ---------- Cutting the plate: a weighted Voronoi diagram inside a circle ---------- */
  // The part of a polygon where nx*x + ny*y <= c.
  function cut(poly, nx, ny, c) {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const da = nx * a[0] + ny * a[1] - c;
      const db = nx * b[0] + ny * b[1] - c;
      if (da <= 0) out.push(a);
      if (da * db < 0) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    return out;
  }
  function areaOf(p) {
    let s = 0;
    for (let i = 0; i < p.length; i++) { const b = p[(i + 1) % p.length]; s += p[i][0] * b[1] - b[0] * p[i][1]; }
    return s / 2;
  }
  function middle(p) {
    let x = 0;
    let y = 0;
    let s = 0;
    for (let i = 0; i < p.length; i++) {
      const a = p[i];
      const b = p[(i + 1) % p.length];
      const k = a[0] * b[1] - b[0] * a[1];
      s += k;
      x += (a[0] + b[0]) * k;
      y += (a[1] + b[1]) * k;
    }
    return s ? [x / (3 * s), y / (3 * s)] : p[0];
  }
  function inset(p, d) {
    let out = p;
    for (let i = 0; i < p.length && out.length > 2; i++) {
      const a = p[i];
      const b = p[(i + 1) % p.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue;
      const nx = (b[1] - a[1]) / len;
      const ny = -(b[0] - a[0]) / len;
      out = cut(out, nx, ny, nx * a[0] + ny * a[1] - d);
    }
    return out;
  }
  // The same recipe always gets the same plate: random numbers from its id.
  function seeded(s) {
    let h = 2166136261;
    for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return () => {
      h = Math.imul(h ^ (h >>> 15), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return ((h ^= h >>> 16) >>> 0) / 4294967296;
    };
  }
  const GAP = 0.8;
  const CIRCLE = Array.from({ length: 56 }, (_, i) => [80 + Math.cos((i / 56) * Math.PI * 2) * 80, 80 + Math.sin((i / 56) * Math.PI * 2) * 80]);
  function mosaic(items, key) {
    if (!items.length) return [];
    const rnd = seeded(key);
    const total = items.reduce((a, x) => a + x.w, 0);
    const full = areaOf(CIRCLE);
    const goal = items.map((x) => (x.w / total) * full);
    let site = items.map(() => [80 + (rnd() - 0.5) * 96, 80 + (rnd() - 0.5) * 96]);
    let w = goal.map((g) => g / Math.PI);
    let cells = [];
    // Each round moves the sites to the middle of their piece and its size towards its goal.
    for (let k = 0; k < 90; k++) {
      cells = site.map((a, i) => {
        let p = CIRCLE;
        for (let j = 0; j < site.length && p.length; j++) {
          if (j === i) continue;
          const b = site[j];
          p = cut(p, 2 * (b[0] - a[0]), 2 * (b[1] - a[1]), b[0] ** 2 + b[1] ** 2 - a[0] ** 2 - a[1] ** 2 + w[i] - w[j]);
        }
        return p;
      });
      if (k === 89) break;
      site = site.map((s, i) => (cells[i].length > 2 ? middle(cells[i]) : [s[0] + (rnd() - 0.5) * 8, s[1] + (rnd() - 0.5) * 8]));
      w = w.map((v, i) => Math.max(1, v + (goal[i] - (cells[i].length > 2 ? Math.abs(areaOf(cells[i])) : 0)) * 0.22));
    }
    const out = [];
    cells.forEach((c, i) => {
      const p = c.length > 2 ? inset(c, GAP) : [];
      if (p.length > 2) out.push({ i: items[i].i, color: items[i].color, d: 'M' + p.map((a) => a[0].toFixed(1) + ' ' + a[1].toFixed(1)).join('L') + 'Z' });
    });
    return out;
  }

  const SKIP = /\bwater\b|^salt|^fine salt|^sea salt|black pepper|^pepper$|^oil|cooking spray|frying oil|baking (soda|powder)/i;
  const kept = new Map(); // id@updatedAt -> pieces
  function reveal(r) {
    const key = r.id + '@' + (r.updatedAt || 0);
    if (kept.has(key)) return kept.get(key);
    const list = r.ingredients
      .map((g, i) => ({ i, w: Math.sqrt(Math.max(4, gramsOf(g.qty, g.unit, g.item))), color: colorOf(g.item, g.aisle), name: nameOf(g.item) }))
      .filter((x) => !SKIP.test(x.name))
      .sort((a, b) => b.w - a.w)
      .slice(0, 14);
    for (const x of list) x.w = Math.max(x.w, list[0].w * 0.22); // small things still show
    const p = mosaic(list, r.id);
    kept.set(key, p);
    return p;
  }

  const PLAIN = /^(fresh|raw|dried|ground|white|red|green|small|large|medium|floury|japanese)$/;
  function usedAt(r) {
    return r.ingredients.map((g) => {
      const roots = g.item.toLowerCase().split(/[,(]| or /)[0].trim().split(/\s+/)
        .filter((x) => x.length > 2 && !PLAIN.test(x))
        .map((x) => x.replace(/(oes|es|s)$/, (m) => (m === 'oes' ? 'o' : '')));
      return r.steps.findIndex((s) => roots.some((x) => new RegExp('\\b' + x.replace(/[^\p{L}\p{N}]/gu, '.')).test(s.toLowerCase())));
    });
  }

  /* ---------- As markup ---------- */
  const photoOf = (id) => (PHOTOS[id] ? `photos/${id}.webp` : '');
  const imageOf = (src, more) => `<image href="${src}" width="160" height="160" preserveAspectRatio="xMidYMid slice"${more}/>`;

  // A dish on its plate: the photo, or the plate drawn from its ingredients when there is none.
  function plateHtml(r) {
    const src = photoOf(r.id);
    return '<span class="plate">' + (src
      ? `<img src="${src}" alt="" loading="lazy" decoding="async" draggable="false">`
      : `<svg viewBox="0 0 160 160" aria-hidden="true"><circle cx="80" cy="80" r="80" class="well"/>${reveal(r).map((x) => `<path d="${x.d}" style="fill:var(--f-${x.color})"/>`).join('')}</svg>`) + '</span>';
  }

  // The plate while cooking. Each piece says at which step it comes in (data-at, from 1); what no
  // step names comes with the last one, and so does the whole photo, which closes the gaps.
  function cookPlateHtml(r) {
    const src = photoOf(r.id);
    const used = usedAt(r);
    const last = r.steps.length;
    const pieces = reveal(r).map((x) => {
      const at = used[x.i] < 0 ? last : used[x.i] + 1;
      return `<clipPath id="cut${x.i}"><path d="${x.d}"/></clipPath><path d="${x.d}" class="slot"/><path d="${x.d}" class="halo" data-at="${at}"/>`
        + `<g class="piece" data-at="${at}">${src ? imageOf(src, ` clip-path="url(#cut${x.i})"`) : `<path d="${x.d}" style="fill:var(--f-${x.color})"/>`}</g>`;
    });
    return `<span class="plate"><svg viewBox="0 0 160 160" aria-hidden="true">${pieces.join('')}${src ? imageOf(src, ` class="piece" data-at="${last}"`) : ''}</svg></span>`;
  }

  const api = { PHOTOS, colorOf, gramsOf, reveal, usedAt, photoOf, plateHtml, cookPlateHtml };
  root.KitchenPlates = api;
})(self);
