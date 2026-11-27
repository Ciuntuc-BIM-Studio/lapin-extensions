// The revocation list (lapin-pro docs/plan-extension-modules.md §4.3): extension versions the catalogue withdraws after
// they were published, by id and version or by the package's SHA-256, each with its reason. Kept by hand in revoked.json at
// the repository's root (changed by pull request, like a manifest) and published by tools/publish.mjs, signed by the store
// key like the index, at lapinbim.com/extensions/revoked.json (+ revoked.json.sig), beside index.json:
//
//   { "format": "lapin-extensions-revoked", "version": 1, "generated": "<ISO time, set by publish>",
//     "revoked": [ { "id": "<extension id>", "versions": ["1.0.0"] | ["*"], "sha256": ["<package SHA-256>"],
//                    "reason": "<one or two sentences, shown to users>", "date": "YYYY-MM-DD" } ] }
//
// An entry names versions, SHA-256s, or both (it matches either); "*" is every version. A revoked version is left out of the
// index (nobody installs it again); Lapin disables an installed extension module it names at its next start, with the reason
// (content packs keep today's rule: what is installed stays). The list only grows: an entry is removed only when it was
// wrong. Node 22, no dependencies.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const REVOKED_FILE = 'revoked.json';
export const REVOKED_FORMAT = 'lapin-extensions-revoked';

const ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const ENTRY_KEYS = ['id', 'versions', 'sha256', 'reason', 'date'];

/** What is wrong with a revocation list, in sentences (none: it is good). */
export function validateRevoked(o) {
  const e = [];
  if (!o || typeof o !== 'object' || Array.isArray(o)) return ['revoked.json is not a JSON object.'];
  if (o.format !== REVOKED_FORMAT) e.push(`revoked.json: format must be ${REVOKED_FORMAT}.`);
  if (o.version !== 1) e.push('revoked.json: version must be 1.');
  if (o.generated !== undefined && (typeof o.generated !== 'string' || Number.isNaN(Date.parse(o.generated)))) e.push('revoked.json: generated must be an ISO time.');
  if (!Array.isArray(o.revoked)) { e.push('revoked.json: revoked must be a list.'); return e; }
  o.revoked.forEach((r, i) => {
    const at = `revoked[${i}]`;
    if (!r || typeof r !== 'object' || Array.isArray(r)) { e.push(`${at} is not an object.`); return; }
    for (const k of Object.keys(r)) if (!ENTRY_KEYS.includes(k)) e.push(`${at}.${k} is not a revocation field (${ENTRY_KEYS.join(', ')}).`);
    if (typeof r.id !== 'string' || !ID.test(r.id) || r.id.length > 64) e.push(`${at}.id must be an extension id.`);
    const vs = r.versions, hs = r.sha256;
    if (vs !== undefined && (!Array.isArray(vs) || !vs.length || vs.some((v) => typeof v !== 'string' || (v !== '*' && !SEMVER.test(v))))) e.push(`${at}.versions must be versions (1.0.0), or ["*"] for every version.`);
    if (hs !== undefined && (!Array.isArray(hs) || !hs.length || hs.some((h) => typeof h !== 'string' || !SHA256.test(h)))) e.push(`${at}.sha256 must be packages' SHA-256 (64 lowercase hex digits).`);
    if (vs === undefined && hs === undefined) e.push(`${at} names no version and no SHA-256: it would revoke nothing.`);
    if (typeof r.reason !== 'string' || !r.reason.trim() || r.reason.length > 500) e.push(`${at}.reason is required, at most 500 characters: users read it.`);
    if (typeof r.date !== 'string' || !DATE.test(r.date)) e.push(`${at}.date must be the day it was revoked (YYYY-MM-DD).`);
  });
  return e;
}

/** The list kept in the repository (revoked.json at its root); none there: an empty list. Throws when it is not good. */
export function readRevoked(root) {
  const path = join(root, REVOKED_FILE);
  if (!existsSync(path)) return { format: REVOKED_FORMAT, version: 1, revoked: [] };
  let o;
  try { o = JSON.parse(readFileSync(path, 'utf8')); } catch (x) { throw new Error(`revoked.json is not JSON: ${x.message}`); }
  const errs = validateRevoked(o);
  if (errs.length) throw new Error(errs[0]);
  return o;
}

/** Whether a revocation entry names this manifest's version or package. */
export const revokes = (r, m) => r.id === m.id && ((r.versions ?? []).some((v) => v === '*' || v === m.version) || (r.sha256 ?? []).includes(m.package?.sha256));

/** The entry that revokes this manifest, or null. */
export const revocationOf = (list, m) => (list?.revoked ?? []).find((r) => revokes(r, m)) ?? null;

/** The list as published: its entries in id order, the time it was made. Its exact bytes are what the store key signs. */
export function revokedText(list, now = new Date()) {
  const revoked = [...(list?.revoked ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)));
  return JSON.stringify({ format: REVOKED_FORMAT, version: 1, generated: now.toISOString(), revoked }, null, 2) + '\n';
}
