#!/usr/bin/env node
/* The same photos from a terminal, for Claude Code after it posted a recipe:
 *   node mcp/photo.mjs find "seco de carne" "Ecuadorian beef stew"    saves them in a temp folder, to look at
 *   node mcp/photo.mjs add <recipe id> <photo id>
 * KITCHEN_SECRETS names the secrets file, as for server.mjs. */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findPhotos, addPhoto } from './photos.mjs';

const [what, ...args] = process.argv.slice(2);
try {
  if (what === 'find' && args.length) {
    const dir = mkdtempSync(join(tmpdir(), 'dish-'));
    const found = await findPhotos(args.slice(0, 3));
    for (const p of found) { const f = join(dir, p.id + '.jpg'); writeFileSync(f, p.thumb); console.log(`${p.id}  ${p.title}  ${f}`); }
    if (!found.length) console.log('Nothing found. Try other words.');
  } else if (what === 'add' && /^[a-z0-9]{8,32}$/.test(args[0] || '') && /^(c\d{1,12}|o[0-9a-f-]{36})$/.test(args[1] || '')) {
    const { title, credit } = await addPhoto(args[0], args[1]);
    console.log(`"${title}" has its photo now (by ${credit.by}, ${credit.lic}).`);
  } else {
    console.log('node mcp/photo.mjs find "<dish>" ["<other words>"]   or   node mcp/photo.mjs add <recipe id> <photo id>');
    process.exitCode = 1;
  }
} catch (e) { console.error(String(e.message || e)); process.exitCode = 1; }
