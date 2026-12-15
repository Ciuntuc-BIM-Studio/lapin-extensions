// The revocation list (revoked.mjs), drafts and the catalogue's own rules for modules (lib.mjs), and what the index keeps
// (catalogue.mjs publishable): npm test
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildIndex, publishable, readManifests } from './catalogue.mjs';
import { moduleManifest } from './fixtures.mjs';
import { catalogueProblems, isDraft, placeholdersOf, validateManifest } from './lib.mjs';
import { readRevoked, revocationOf, revokedText, validateRevoked } from './revoked.mjs';
import { rawPublicKey, signatureFile, verifyBytes } from './sign.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const list = (revoked) => ({ format: 'lapin-extensions-revoked', version: 1, revoked });
const entry = (over = {}) => ({ id: 'ro.ciuntucbimstudio.fixture-module', versions: ['1.0.0'], reason: 'It deleted files outside the project.', date: '2026-11-27', ...over });

test('the repository\'s revoked.json is a good list', () => {
  assert.deepEqual(validateRevoked(JSON.parse(readFileSync(join(root, 'revoked.json'), 'utf8'))), []);
  assert.equal(readRevoked(root).format, 'lapin-extensions-revoked');
});

test('a revocation names versions, SHA-256s or both, with a reason and a day', () => {
  assert.deepEqual(validateRevoked(list([entry(), entry({ versions: undefined, sha256: ['a'.repeat(64)] }), entry({ versions: ['*'] })])), []);
  assert.match(validateRevoked(list([entry({ versions: undefined })])).join(), /names no version and no SHA-256/);
  assert.match(validateRevoked(list([entry({ versions: ['1.0'] })])).join(), /versions must be versions/);
  assert.match(validateRevoked(list([entry({ versions: [] })])).join(), /versions must be versions/);
  assert.match(validateRevoked(list([entry({ sha256: ['A'.repeat(64)] })])).join(), /sha256 must be/);
  assert.match(validateRevoked(list([entry({ reason: ' ' })])).join(), /reason is required/);
  assert.match(validateRevoked(list([entry({ date: '27.11.2026' })])).join(), /date must be/);
  assert.match(validateRevoked(list([entry({ why: 'x' })])).join(), /why is not a revocation field/);
  assert.match(validateRevoked(list([entry({ id: 'Not An Id' })])).join(), /id must be an extension id/);
  assert.match(validateRevoked({ format: 'x', version: 2, revoked: {} }).join(), /format must be.*version must be 1.*revoked must be a list/);
});

test('what a revocation matches: the id and a version, every version, or the package', () => {
  const m = { id: 'ro.ciuntucbimstudio.fixture-module', version: '1.0.0', package: { sha256: 'b'.repeat(64) } };
  assert.ok(revocationOf(list([entry()]), m));
  assert.ok(revocationOf(list([entry({ versions: ['*'] })]), { ...m, version: '3.1.0' }));
  assert.ok(revocationOf(list([entry({ versions: undefined, sha256: ['b'.repeat(64)] })]), { ...m, version: '9.0.0' }));
  assert.equal(revocationOf(list([entry()]), { ...m, version: '1.0.1' }), null);
  assert.equal(revocationOf(list([entry()]), { ...m, id: 'ro.x.other' }), null);
  assert.equal(revocationOf(null, m), null);
});

test('the published list: sorted, dated, its exact bytes signed like the index', () => {
  const text = revokedText(list([entry({ id: 'ro.z.b' }), entry({ id: 'ro.a.a' })]), new Date('2026-11-27T10:00:00Z'));
  const o = JSON.parse(text);
  assert.deepEqual(o.revoked.map((r) => r.id), ['ro.a.a', 'ro.z.b']);
  assert.equal(o.generated, '2026-11-27T10:00:00.000Z');
  assert.deepEqual(validateRevoked(o), []);
  const { privateKey } = generateKeyPairSync('ed25519');
  const sig = JSON.parse(signatureFile(privateKey, text));
  assert.equal(sig.format, 'lapin-signature');
  assert.equal(verifyBytes(rawPublicKey(privateKey), sig, Buffer.from(text)), true);
  assert.equal(verifyBytes(rawPublicKey(privateKey), sig, Buffer.from(text.replace('ro.a.a', 'ro.a.b'))), false);
});

test('drafts: every value still PLACEHOLDER found; a draft is left out of the index, kept in a local one', () => {
  const m = moduleManifest();
  assert.deepEqual(placeholdersOf(m), []);
  const draft = { ...m, license: 'LicenseRef-PLACEHOLDER', eula: { file: 'EULA.txt', version: 'PLACEHOLDER-1' }, tags: ['x', 'PLACEHOLDER'] };
  assert.deepEqual(placeholdersOf(draft), ['license', 'eula.version', 'tags[1]']);
  assert.equal(isDraft(draft), true);
  const revoked = list([entry({ id: 'ro.x.gone', versions: ['*'] })]);
  const gone = { ...m, id: 'ro.x.gone' };
  const r = publishable([m, draft, gone], { revoked });
  assert.deepEqual(r.list, [m]);
  assert.deepEqual(r.drafts.map((d) => d.placeholders), [['license', 'eula.version', 'tags[1]']]);
  assert.deepEqual(r.revoked.map((x) => x.m.id), ['ro.x.gone']);
  assert.deepEqual(publishable([draft], { local: true }).list, [draft]);
  assert.deepEqual(buildIndex([m, draft, gone], { revoked }).extensions.map((x) => x.id), [m.id]);
});

test('the catalogue\'s rules for a module: its pinned source; package.source and package.module for modules only', () => {
  const m = moduleManifest();
  assert.deepEqual(catalogueProblems(m), []);
  assert.match(catalogueProblems({ ...m, package: { ...m.package, source: undefined } }).join(), /names its source/);
  const src = (over) => catalogueProblems({ ...m, package: { ...m.package, source: { ...m.package.source, ...over } } }).join(' ');
  assert.match(src({ commit: 'abc' }), /commit must be the full commit/);
  assert.match(src({ lapinPro: 'main' }), /lapinPro must be the full lapin-pro commit/);
  assert.match(src({ repo: 'git@github.com:x/y.git' }), /repo must be the https address/);
  assert.match(src({ dotnet: '10.0.x' }), /dotnet must be the exact .NET SDK/);
  assert.match(src({ node: 'latest' }), /node must be the Node version/);
  assert.match(src({ tag: '-bad' }), /tag must be a tag name/);
  assert.match(src({ branch: 'main' }), /package\.source\.branch is not a source field/);
  const ui = { ...moduleManifest(), engine: undefined, contract: undefined, ui: {}, sdk: '1.x' };
  assert.deepEqual(catalogueProblems({ ...ui, package: { ...ui.package, source: { ...ui.package.source, dotnet: undefined } } }), [], 'an interface half only needs no .NET SDK');
  const withInfo = (module) => catalogueProblems({ ...m, package: { ...m.package, module } }).join(' ');
  assert.equal(withInfo({ requires: { planning: '^1' }, files: 5, unpacked: 900, desktopOnly: true }), '');
  assert.match(withInfo({ requires: {}, files: 5, unpacked: 900 }), /package\.module is written by publish\.mjs/);
  const hatches = { schema: 1, kind: 'hatches', package: { url: 'https://x.org/a.pat', sha256: 'a'.repeat(64), size: 3, source: m.package.source } };
  assert.match(catalogueProblems(hatches).join(), /package\.source is for an extension module only/);
});

test('planning-plus\'s catalogue entry: a good manifest, MIT, no placeholders, no EULA, listed in the index', () => {
  const m = readManifests(root).find((x) => x.id === 'ro.ciuntucbimstudio.planning-plus');
  assert.ok(m, 'listed');
  assert.deepEqual([...validateManifest(m), ...catalogueProblems(m)], []);
  assert.deepEqual(placeholdersOf(m), []);
  assert.equal(m.license, 'MIT');
  assert.equal(m.eula, undefined);
  assert.ok(buildIndex(readManifests(root)).extensions.some((x) => x.id === m.id));
  // The package's own manifest.json is this one but for package: planning-plus's manifest.json at the pinned commit.
  const { package: pkg, ...inner } = m;
  assert.equal(pkg.source.commit.length, 40);
  assert.ok(inner.permissions.includes('full'));
});
