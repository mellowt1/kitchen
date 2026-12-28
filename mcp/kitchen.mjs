/* The kitchen on the paul-hub Worker, with the kitchen code: what server.mjs and photo.mjs share.
 * The code is read from a local, gitignored secrets file (KITCHEN_SECRETS). It is never logged and
 * never returned, and never part of an error. */
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const API = (process.env.KITCHEN_API || 'https://paul-hub.paul-o-a04.workers.dev').replace(/\/$/, '');

function kitchenCode() {
  const file = process.env.KITCHEN_SECRETS;
  if (!file) throw new Error('KITCHEN_SECRETS is not set (in the Claude Desktop config, or for photo.mjs in the environment).');
  const m = readFileSync(file, 'utf8').match(/^KITCHEN_CODE=(.+)$/m);
  const code = m && m[1].trim();
  if (!code || !/^[a-z0-9]{16,64}$/.test(code)) throw new Error('No valid KITCHEN_CODE in the secrets file.');
  return code;
}

// body: an object goes as JSON, bytes as a JPEG.
export async function call(path, body) {
  const url = `${API}/api/kitchen/${kitchenCode()}${path}`;
  const bytes = body instanceof Uint8Array;
  const init = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': bytes ? 'image/jpeg' : 'application/json' }, body: bytes ? body : JSON.stringify(body) };
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(bytes ? 60000 : 15000) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Kitchen answered ${r.status}${data.error ? ': ' + data.error : ''}`);
  return data;
}

export async function records() {
  const { items = [] } = await call('');
  return items.filter((i) => !i.deletedAt);
}

export async function send(ops) {
  const out = await call('/ops', { ops });
  if (out.rejected && out.rejected.length) throw new Error(`Kitchen refused ${out.rejected.length} of ${ops.length} changes. Check the fields against the tool description.`);
  return out;
}

export const newId = () => {
  const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (const b of randomBytes(24)) { if (b < 252) s += a[b % 36]; if (s.length === 12) break; }
  return s;
};
