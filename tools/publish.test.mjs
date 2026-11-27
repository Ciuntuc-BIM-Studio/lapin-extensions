// tools/publish.mjs run on a fixture catalogue with a throwaway key (never the store key): an extension module published
// from its rebuilt package (no network), a draft and a revoked version left out, the revocation list signed. npm test
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { moduleManifest, modulePackage } from './fixtures.mjs';
import { packageMessage } from './lib.mjs';
import { rawPublicKey, verifyBytes } from './sign.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'lapin-publish-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
const write = (path, data) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, data); };

const { privateKey } = generateKeyPairSync('ed25519');
const keyFile = join(tmp, 'throwaway-key.pem');
writeFileSync(keyFile, privateKey.export({ format: 'pem', type: 'pkcs8', cipher: 'aes-256-cbc', passphrase: 'throwaway' }));
const raw = rawPublicKey(privateKey);

const named = (id, over = {}) => moduleManifest({ id, contents: { file: `${id}-1.0.0.lapinext` }, ...over });

/** A catalogue checkout: its manifests, revoked.json, and the rebuilt packages in dist/modules. */
function catalogue(name, { license } = {}) {
  const root = join(tmp, name);
  const good = modulePackage(named('ro.ciuntucbimstudio.fixture-module'), { license });
  const draft = named('ro.ciuntucbimstudio.fixture-draft', { license: 'LicenseRef-PLACEHOLDER' });
  const gone = named('ro.ciuntucbimstudio.fixture-gone');
  for (const m of [good.manifest, draft, gone]) write(join(root, 'extensions', m.id, 'manifest.json'), JSON.stringify(m, null, 2));
  write(join(root, 'dist', 'modules', good.manifest.id, '1.0.0', good.manifest.contents.file), good.bytes);
  write(join(root, 'revoked.json'), JSON.stringify({ format: 'lapin-extensions-revoked', version: 1, revoked: [{ id: gone.id, versions: ['*'], reason: 'Withdrawn by its author.', date: '2026-11-27' }] }));
  return { root, good };
}

const publish = (root, ...args) => spawnSync(process.execPath, [join(here, 'publish.mjs'), '--root', root, '--out', join(root, 'out'), ...args], {
  encoding: 'utf8', env: { ...process.env, LAPIN_STORE_KEY_PASSWORD: 'throwaway', DEPLOY_SERVER: '' },
});

test('a module published: its rebuilt package copied and signed, package.module in its entry, its store page; a draft and a revoked version left out', () => {
  const { root, good } = catalogue('ok');
  const r = publish(root, '--key', keyFile);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /left out ro\.ciuntucbimstudio\.fixture-draft 1\.0\.0: a draft, PLACEHOLDER in license/);
  assert.match(r.stdout, /left out ro\.ciuntucbimstudio\.fixture-gone 1\.0\.0: revoked on 2026-11-27/);
  const ext = join(root, 'out', 'extensions');
  const text = readFileSync(join(ext, 'index.json'), 'utf8');
  assert.equal(verifyBytes(raw, JSON.parse(readFileSync(join(ext, 'index.json.sig'), 'utf8')), Buffer.from(text)), true);
  const index = JSON.parse(text);
  assert.deepEqual(index.extensions.map((m) => m.id), ['ro.ciuntucbimstudio.fixture-module']);
  const [m] = index.extensions;
  assert.equal(verifyBytes(raw, m.package.signature, packageMessage(m)), true);
  assert.deepEqual(m.package.module, { requires: { cost: '^1', planning: '^1' }, files: 6, unpacked: m.package.module.unpacked, desktopOnly: true });
  assert.ok(m.package.module.unpacked > 1000);
  assert.deepEqual(m.package.source, good.manifest.package.source);
  assert.equal(m.package.mirror, `https://lapinbim.com/extensions/files/${m.id}/1.0.0/${m.contents.file}`);
  assert.ok(readFileSync(join(ext, 'files', m.id, '1.0.0', m.contents.file)).equals(good.bytes));
  // The revocation list, signed like the index.
  const rtext = readFileSync(join(ext, 'revoked.json'), 'utf8');
  assert.equal(verifyBytes(raw, JSON.parse(readFileSync(join(ext, 'revoked.json.sig'), 'utf8')), Buffer.from(rtext)), true);
  assert.equal(JSON.parse(rtext).revoked[0].id, 'ro.ciuntucbimstudio.fixture-gone');
  // Its store page: the warning, its licence and EULA texts from the package, the download behind the EULA.
  const page = readFileSync(join(root, 'out', 'site', 'extension', m.id, 'index.html'), 'utf8');
  assert.ok(page.includes('data-module-warning'));
  assert.ok(page.includes('The fixture EULA: you accept it.'));
  assert.ok(page.includes('The fixture licence &lt;b&gt;terms&lt;/b&gt;.'), 'the licence text escaped');
  assert.match(page, /data-eula-download hidden/);
});

test('a module is never published unsigned', () => {
  const { root } = catalogue('unsigned');
  const r = publish(root, '--unsigned');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /an extension module is never published unsigned/);
});

test('a module whose package\'s licence still says PLACEHOLDER is refused', () => {
  const { root } = catalogue('placeholder', { license: 'PLACEHOLDER: the licence comes here.\n' });
  const r = publish(root, '--key', keyFile);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /its package's LICENSE\.txt still says PLACEHOLDER/);
});
