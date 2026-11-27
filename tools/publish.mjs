#!/usr/bin/env node
// What lapinbim.com/extensions/ and store.lapinbim.com serve, built on the maintainer's computer (the store key never
// leaves it), into dist/publish/:
//   extensions/index.json        the index, each package named at its copy (--mirror) and its counting address
//                                (--download), each package's SHA-256 signed by the store key
//   extensions/index.json.sig    the index's own signature (lapin-signature v1)
//   extensions/files/<id>/<version>/<file>   the copies, each downloaded from its manifest's url and checked (size, SHA-256)
//   site/                        the store's pages (site/build.mjs) for that index
//   paid/<id>/<version>/<file>   paid packages (stage 2a) handed over privately, from private/ (git-ignored), checked;
//                                uploaded to <dir>/store-data/paid/, which the store serves only to a valid licence key
//                                (never under public/). A paid package the author uploaded to the store is already there.
//   extensions/revoked.json      the revocation list (revoked.json at the repository's root, tools/revoked.mjs), with
//                                revoked.json.sig, signed like the index; the versions it names are left out of the index
//
// Extension modules (kind module, stage S6): the package is the one tools/build-module.mjs rebuilt from its pinned source
// (dist/modules/<id>/<version>/<file>, the same bytes as the manifest names), else downloaded from package.url; either way
// checked whole (lapinext.mjs) before it is copied. Its index entry gets package.module (the modules it needs with their
// api ranges, its files, what they unpack to, desktop only) and its store page shows its licence and EULA texts, read from
// the package. A module is never published unsigned, and a package whose licence or EULA still says PLACEHOLDER is refused.
// Drafts (a manifest value still PLACEHOLDER) are left out of the index, each said.
//
//   node tools/publish.mjs                        signed with ~/.lapin/store-key.pem (its password: the keychain item
//                                                 lapin-store-key, or LAPIN_STORE_KEY_PASSWORD)
//   node tools/publish.mjs --key <file>           another key file
//   node tools/publish.mjs --unsigned             before the store key exists (Lapin accepts an unsigned default
//                                                 catalogue only while it carries no store key)
//   node tools/publish.mjs --upload               then copied to the server (rsync; DEPLOY_SERVER and DEPLOY_DIR from
//                                                 the environment or .env, git-ignored): <dir>/store-data/public/
//   node tools/publish.mjs --root <checkout>      another catalogue checkout (the tests' fixture)
// Files already copied (same SHA-256) are not downloaded again. Node 22, no dependencies (rsync for --upload).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../site/build.mjs';
import { buildIndex, publishable, readManifests } from './catalogue.mjs';
import { checkLapinext, moduleTexts, packageModuleInfo } from './lapinext.mjs';
import { isPaid, MAX_PACKAGE, PLACEHOLDER, sha256 } from './lib.mjs';
import { readRevoked, revokedText } from './revoked.mjs';
import { DEFAULT_KEY, loadKeyFile, signatureFile, signIndex } from './sign.mjs';

const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const root = resolve(opt('--root', join(dirname(fileURLToPath(import.meta.url)), '..')));
const out = opt('--out', join(root, 'dist', 'publish'));
const mirror = opt('--mirror', 'https://lapinbim.com/extensions/files/');
const download = opt('--download', 'https://store.lapinbim.com/api/download/');
const unsigned = argv.includes('--unsigned');

const env = { ...process.env };
if (existsSync(join(root, '.env'))) for (const line of readFileSync(join(root, '.env'), 'utf8').split('\n')) {
  const m = /^\s*([A-Z_]+)=(.*)$/.exec(line);
  if (m && env[m[1]] === undefined) env[m[1]] = m[2].trim();
}

const die = (msg) => { console.error(`✗ ${msg}`); process.exit(1); };

let index, revoked;
try {
  const manifests = readManifests(root);
  revoked = readRevoked(root);
  const left = publishable(manifests, { revoked });
  for (const { m, placeholders } of left.drafts) console.log(`  left out ${m.id} ${m.version}: a draft, PLACEHOLDER in ${placeholders.join(', ')} (fill them in to publish it)`);
  for (const { m, revocation } of left.revoked) console.log(`  left out ${m.id} ${m.version}: revoked on ${revocation.date}`);
  index = buildIndex(manifests, { mirror, download, revoked });
} catch (e) { die(e.message); }
if (unsigned && index.extensions.some((m) => m.kind === 'module')) die('an extension module is never published unsigned: Lapin loads only signed modules (drop --unsigned, sign with the store key)');

/** A module's package: the one rebuilt from its source (tools/build-module.mjs), else none here (downloaded below). */
const builtPath = (m) => join(root, 'dist', 'modules', m.id, m.version, m.contents.file);
/** The texts each module's store page shows, read from its package: { [id]: { license, eula } }. */
const texts = {};

// The copies: each package checked before it is kept. A paid one gets no public copy: its file, when handed over privately
// (private/<id>/<version>/<file>), is checked and kept apart for the store's paid folder.
for (const m of index.extensions) {
  if (isPaid(m)) {
    const own = join(root, 'private', m.id, m.version, m.contents.file);
    if (!existsSync(own)) { console.log(`  paid ${m.id} ${m.version}: no private/ copy here (the store keeps the file its author uploaded)`); continue; }
    const bytes = readFileSync(own);
    if (bytes.length !== m.package.size || sha256(bytes) !== m.package.sha256) die(`${m.id}: private/${m.id}/${m.version}/${m.contents.file} is not the file its manifest names (size or SHA-256)`);
    const to = join(out, 'paid', m.id, m.version, m.contents.file);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, bytes);
    console.log(`  paid ${m.id} ${m.version}: kept for the store's paid folder`);
    continue;
  }
  const path = join(out, 'extensions', 'files', m.id, m.version, m.contents.file);
  const kept = [path, ...(m.kind === 'module' ? [builtPath(m)] : [])].find((f) => existsSync(f) && sha256(readFileSync(f)) === m.package.sha256);
  let bytes;
  if (kept) bytes = readFileSync(kept);
  else {
    const res = await fetch(m.package.url, { redirect: 'follow' }).catch((e) => die(`${m.id}: ${e.message}`));
    if (!res.ok) die(`${m.id}: ${m.package.url} answered ${res.status}${m.kind === 'module' ? ' (an extension module: node tools/build-module.mjs --only ' + m.id + ' rebuilds it from its source first)' : ''}`);
    bytes = Buffer.from(await res.arrayBuffer());
  }
  if (bytes.length > MAX_PACKAGE || bytes.length !== m.package.size) die(`${m.id}: the package is ${bytes.length} bytes, its manifest says ${m.package.size}`);
  if (sha256(bytes) !== m.package.sha256) die(`${m.id}: the package's SHA-256 is not its manifest's`);
  if (m.kind === 'module') {
    try { checkLapinext(bytes, m); } catch (e) { die(`${m.id}: ${e.message}`); }
    const t = moduleTexts(bytes, m);
    for (const [what, text] of [['LICENSE.txt', t.license], [m.eula?.file, t.eula]]) if (text?.includes(PLACEHOLDER)) die(`${m.id}: its package's ${what} still says ${PLACEHOLDER}: the licence texts are filled in before a module is published`);
    if (!existsSync(builtPath(m))) console.log(`  ${m.id} ${m.version}: not rebuilt from its source here (tools/build-module.mjs); the catalogue's CI did it for its pull request`);
    m.package.module = packageModuleInfo(bytes, m);
    texts[m.id] = t;
  }
  if (kept === path) continue;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
  console.log(`  copied ${m.id} ${m.version}`);
}

// The index, signed unless asked not to.
const indexPath = join(out, 'extensions', 'index.json');
const revokedPath = join(out, 'extensions', 'revoked.json');
const revokedJson = revokedText(revoked);
mkdirSync(dirname(indexPath), { recursive: true });
writeFileSync(revokedPath, revokedJson);
if (unsigned) {
  writeFileSync(indexPath, JSON.stringify(index, null, 2) + '\n');
  rmSync(`${indexPath}.sig`, { force: true });
  rmSync(`${revokedPath}.sig`, { force: true });
  console.log(`${index.extensions.length} extension(s), unsigned → ${indexPath}`);
} else {
  const keyFile = opt('--key', DEFAULT_KEY);
  if (!existsSync(keyFile)) die(`no store key at ${keyFile} (lapin-pro: node scripts/store-key.mjs makes it; --unsigned before it exists)`);
  let key;
  try { key = loadKeyFile(keyFile); } catch (e) { die(`the store key could not be read (${e.message}): its password is the keychain item lapin-store-key, or LAPIN_STORE_KEY_PASSWORD`); }
  const signed = signIndex(index, key);
  index = signed.index;
  writeFileSync(indexPath, signed.text);
  writeFileSync(`${indexPath}.sig`, signed.sig);
  writeFileSync(`${revokedPath}.sig`, signatureFile(key, revokedJson));
  console.log(`${index.extensions.length} extension(s), signed by key ${JSON.parse(signed.sig).keyId} → ${indexPath}`);
}
console.log(`${revoked.revoked.length} revocation(s) → ${revokedPath}`);

// The store's pages.
rmSync(join(out, 'site'), { recursive: true, force: true });
buildSite({ index, root, out: join(out, 'site'), store: '/api/', texts });
console.log(`site → ${join(out, 'site')}`);

const server = env.DEPLOY_SERVER, dir = env.DEPLOY_DIR ?? '/opt/lapin';
const target = `${server ?? '<server>'}:${dir}/store-data/public/`;
if (argv.includes('--upload')) {
  if (!server) die('DEPLOY_SERVER is not set (.env, see .env.example)');
  // Files are never deleted on the server (old versions stay downloadable); the site is replaced whole.
  for (const [from, to, del] of [[join(out, 'extensions') + '/', `${target}extensions/`, false], [join(out, 'site') + '/', `${target}site/`, true]]) {
    // No --chmod: macOS's rsync (openrsync) refuses it; the modes and owner are set on the server below.
    const r = spawnSync('rsync', ['-rlt', ...(del ? ['--delete'] : []), from, to], { stdio: 'inherit' });
    if (r.status !== 0) die(`rsync to ${to} failed`);
  }
  // Paid packages to the store's own folder, outside public/: served to a valid licence key only.
  if (existsSync(join(out, 'paid'))) {
    const r = spawnSync('rsync', ['-rlt', join(out, 'paid') + '/', `${server}:${dir}/store-data/paid/`], { stdio: 'inherit' });
    if (r.status !== 0) die('rsync of the paid packages failed');
  }
  // The store container runs as 1000:1000 and reads only: directories 755, files 644.
  const pub = `${dir}/store-data/public`;
  const paid = `${dir}/store-data/paid`;
  const fix = spawnSync('ssh', ['-o', 'BatchMode=yes', server, `chown -R 1000:1000 '${pub}' && find '${pub}' -type d -exec chmod 755 {} + && find '${pub}' -type f -exec chmod 644 {} + && if [ -d '${paid}' ]; then chown -R 1000:1000 '${paid}' && find '${paid}' -type d -exec chmod 750 {} + && find '${paid}' -type f -exec chmod 640 {} +; fi`], { stdio: 'inherit' });
  if (fix.status !== 0) die(`setting the modes under ${pub} failed`);
  console.log(`uploaded to ${target}`);
} else {
  console.log(`To publish: node tools/publish.mjs --upload   (rsync to ${target})`);
}
