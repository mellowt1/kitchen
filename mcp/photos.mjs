/* A free photo for a recipe: Wikipedia, Wikimedia Commons and Openverse (Flickr and others), JPEGs with a licence
 * that lets anyone use them. Only the words looked for leave this PC.
 *
 *   findPhotos(words)              up to 8 { id, title, thumb } (thumb: JPEG bytes, to look at)
 *   addPhoto(recipeId, photoId)    the photo goes to the Worker, private like the recipes, with its maker
 *
 * An id is c<page number> on Commons or o<uuid> on Openverse, so nothing is kept between the two. */
import { call, records, send, newId } from './kitchen.mjs';

const UA = { headers: { 'User-Agent': 'recipe-photo-search/1.0' } };
const MAX = 1500000; // as the Worker has it
const SHOW = 8;
const WIDE = 1280;
const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const plain = (s, n) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&quot;/g, "'").replace(/\s+/g, ' ').trim().slice(0, n);

// A site that is asked too much says for how long to stay away: a few seconds are waited out, twice
// at most. A day (Openverse) is a real no.
async function get(url, left = 2) {
  const r = await fetch(url, { ...UA, signal: AbortSignal.timeout(20000) });
  const wait = Number(r.headers.get('retry-after')) || 5;
  if (r.status === 429 && left && wait <= 10) {
    await new Promise((ok) => setTimeout(ok, (wait + 1) * 1000));
    return get(url, left - 1);
  }
  if (r.status === 429) throw Object.assign(new Error('the photo site takes no more searches right now'), { stop: true });
  if (!r.ok) throw new Error('the photo site answered ' + r.status);
  return r;
}
// A question to a search. Commons says it is too busy in the answer itself, with a 200; it
// is often free again seconds later, so it is asked once more. A 429 has had its wait in get().
async function ask(url) {
  for (let left = 1; ; left--) {
    try {
      const d = await (await get(url)).json();
      if (d.error) throw new Error('the photo site is too busy');
      return d;
    } catch (e) {
      if (!left || e.stop) throw e;
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
}
async function jpeg(url) {
  const b = new Uint8Array(await (await get(url)).arrayBuffer());
  return isJpeg(b) && b.length <= MAX ? Buffer.from(b) : null;
}

const COMMONS = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|size|mime|extmetadata';
function fromCommons(p) {
  const i = p.imageinfo && p.imageinfo[0];
  if (!i || i.mime !== 'image/jpeg' || i.width < 800) return null;
  const m = i.extmetadata || {};
  const lic = plain(m.LicenseShortName && m.LicenseShortName.value, 40);
  if (!lic) return null;
  return { id: 'c' + p.pageid, title: plain(p.title.replace(/^File:|\.jpe?g$/gi, ''), 80), small: i.thumburl, big: i.width > WIDE ? i.thumburl : i.url,
    credit: { by: plain(m.Artist && m.Artist.value, 120) || 'Unknown', lic, page: i.descriptionurl.replace(/["'<>\s]/g, encodeURIComponent).replace(/'/g, '%27') } };
}
async function searchCommons(q) {
  const d = await ask(`${COMMONS}&iiurlwidth=330&generator=search&gsrnamespace=6&gsrlimit=12&gsrsearch=${encodeURIComponent(q + ' filemime:image/jpeg')}`);
  return Object.values((d.query && d.query.pages) || {}).sort((a, b) => a.index - b.index).map(fromCommons).filter(Boolean);
}

// The pictures in the Wikipedia article about the dish: no search, so it also answers when that is busy.
async function fromArticle(q) {
  const d = await ask(`https://en.wikipedia.org/w/api.php?action=query&format=json&prop=images&imlimit=30&redirects=1&titles=${encodeURIComponent(q)}`);
  const files = Object.values((d.query && d.query.pages) || {}).flatMap((p) => p.images || []).map((i) => i.title).filter((t) => /\.jpe?g$/i.test(t)).slice(0, 8);
  if (!files.length) return [];
  const c = await ask(`${COMMONS}&iiurlwidth=330&titles=${encodeURIComponent(files.join('|'))}`);
  return Object.values((c.query && c.query.pages) || {}).filter((p) => p.pageid).map(fromCommons).filter(Boolean);
}
// Files whose name starts with the dish, for when the search is too busy.
async function byName(q) {
  const d = await ask(`${COMMONS}&iiurlwidth=330&generator=allimages&gaisort=name&gailimit=20&gaiprefix=${encodeURIComponent(q[0].toUpperCase() + q.slice(1))}`);
  return Object.values((d.query && d.query.pages) || {}).map(fromCommons).filter(Boolean);
}

const OPENVERSE = 'https://api.openverse.org/v1/images/';
function fromOpenverse(i) {
  if (!i || !i.id || (i.width && i.width < 800) || !/^https:\/\//.test(i.url || '') || !/^https:\/\//.test(i.foreign_landing_url || '')) return null;
  const name = { cc0: 'CC0', pdm: 'Public domain' }[i.license] || `CC ${String(i.license).toUpperCase()} ${i.license_version || ''}`.trim();
  return { id: 'o' + i.id, title: plain(i.title, 80), small: i.thumbnail, big: i.url, credit: { by: plain(i.creator, 120) || 'Unknown', lic: name, page: i.foreign_landing_url.replace(/["'<>\s]/g, encodeURIComponent).replace(/'/g, '%27') } };
}
async function searchOpenverse(q) {
  const d = await ask(`${OPENVERSE}?page_size=8&extension=jpg&license=by,by-sa,by-nc,by-nc-sa,cc0,pdm&q=${encodeURIComponent(q)}`);
  return (d.results || []).map(fromOpenverse).filter(Boolean);
}

export async function findPhotos(words) {
  // One after the other on each site: both turn a burst of questions away. Openverse takes 10 searches
  // a day from someone without an account, so it gets one: the last words, which are the English ones.
  const lists = [];
  let busy = '';
  const go = async (search, w) => { try { lists.push(await search(w)); return true; } catch (e) { busy = e.message; return false; } };
  await Promise.all([
    (async () => {
      let search = searchCommons;
      for (const w of words) {
        await go(fromArticle, w);
        if (!await go(search, w)) { search = byName; await go(search, w); }
      }
    })(),
    go(searchOpenverse, words[words.length - 1]),
  ]);
  // The best of every search in turn, so no one search fills the page.
  const pick = new Map();
  for (let i = 0; i < 12; i++) for (const l of lists) if (l[i]) pick.set(l[i].id, l[i]);
  const out = [];
  const until = Date.now() + 25000; // a slow site: fewer to choose from, not an answer that never comes
  for (const p of pick.values()) {
    if (out.length === SHOW || (out.length && Date.now() > until)) break;
    const thumb = await jpeg(p.small).catch(() => null);
    if (thumb) out.push({ id: p.id, title: p.title, thumb });
  }
  // Nothing because a site turned the question away is not the same as nothing there.
  if (!out.length && busy) throw new Error(busy);
  return out;
}

export async function addPhoto(recipeId, photoId) {
  const all = await records();
  const recipe = all.find((x) => x.type === 'recipe' && x.id === recipeId);
  if (!recipe) throw new Error('No recipe with that id.');
  const p = photoId[0] === 'c'
    ? fromCommons(Object.values((await ask(`${COMMONS}&iiurlwidth=${WIDE}&pageids=${photoId.slice(1)}`)).query.pages)[0])
    : fromOpenverse(await ask(OPENVERSE + photoId.slice(1) + '/'));
  const bytes = p && await jpeg(p.big);
  if (!bytes) throw new Error('That photo cannot be used. Choose another.');
  const id = newId();
  const now = Date.now();
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  await send([{ op: 'upsert', type: 'photo', item: { id, recipeId, day, shown: now, credit: p.credit, updatedAt: now } }]);
  try { await call('/photo/' + id, new Uint8Array(bytes)); } catch (e) {
    await send([{ op: 'delete', type: 'photo', item: { id, updatedAt: now + 1 } }]);
    throw e;
  }
  // The ones found before go; his own have no credit and stay.
  const old = all.filter((x) => x.type === 'photo' && x.recipeId === recipeId && x.credit);
  if (old.length) await send(old.map((x) => ({ op: 'delete', type: 'photo', item: { id: x.id, updatedAt: Math.max(now, x.updatedAt + 1) } })));
  return { title: recipe.title, credit: p.credit };
}
