// The reproducible build of an extension module (build-module.mjs), against fixture repositories made here: a lapin-pro
// checkout and a module's source whose scripts/pack.mjs follows the build contract. npm test
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildEnv, buildModule, gitEnv, keep, packageDiff, toolchainProblems } from './build-module.mjs';
import { moduleManifest, modulePackage } from './fixtures.mjs';
import { catalogueProblems, validateManifest } from './lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'lapin-build-module-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

/** A git repository at `dir` with `files`, committed; its commit. */
function repo(dir, files, message = 'one') {
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, '.git'))) git(dir, 'init', '-q');
  for (const [p, t] of Object.entries(files)) write(join(dir, p), t);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

// The fixture module's build: its package from its manifest (fixtures.mjs), as a real pack.mjs builds it from its sources.
// FIXTURE_NONDET puts the time in the dll (a build that is not reproducible); a token reaching the build fails it.
const PACK = `import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { moduleFiles, zip } from ${JSON.stringify(pathToFileURL(join(here, 'fixtures.mjs')).href)};
const arg = (n) => process.argv[process.argv.indexOf(n) + 1];
if (process.env.MODULE_SOURCE_TOKEN || Object.keys(process.env).some((k) => k.startsWith('GIT_CONFIG_'))) { console.error('a token reached the build'); process.exit(3); }
if (!existsSync('linked-lapin-pro')) { console.error('setup.mjs did not run'); process.exit(4); }
if (readFileSync('linked-lapin-pro', 'utf8') !== arg('--lapin-pro')) { console.error('another lapin-pro'); process.exit(5); }
const m = JSON.parse(readFileSync('manifest.json', 'utf8'));
const tag = process.env.FIXTURE_NONDET ? String(process.hrtime.bigint()) : '';
mkdirSync(arg('--out'), { recursive: true });
writeFileSync(join(arg('--out'), m.contents.file), zip(moduleFiles({ ...m, package: {} }, { tag })));
`;
const SETUP = `import { writeFileSync } from 'node:fs';\nwriteFileSync('linked-lapin-pro', process.env.LAPIN_PRO);\n`;

const pro = join(tmp, 'lapin-pro');
const proCommit = repo(pro, { 'README.md': 'lapin-pro\n' });
const src = join(tmp, 'source');
const base = moduleManifest();
const { package: _p, ...inner } = base;
const commit = repo(src, { 'manifest.json': JSON.stringify(inner, null, 2) + '\n', 'setup.mjs': SETUP, 'scripts/pack.mjs': PACK, '.gitignore': 'linked-lapin-pro\n' });
git(src, 'tag', '-a', 'v1.0.0', '-m', 'v1.0.0');

const pinned = (over = {}) => {
  const m = { ...base, package: { ...base.package, source: { ...base.package.source, commit, lapinPro: proCommit, tag: 'v1.0.0', ...over } } };
  return modulePackage(m).manifest;
};
const opts = (name, over = {}) => ({ work: join(tmp, 'work', name), lapinPro: pro, source: src, anyToolchain: true, env: { ...process.env, MODULE_SOURCE_TOKEN: 'secret-token' }, ...over });

test('a module rebuilt from its pinned source: the same bytes twice, its layout and FILES.sha256 checked, the manifest\'s package', () => {
  const m = pinned();
  assert.deepEqual([...validateManifest(m), ...catalogueProblems(m)], []);
  const r = buildModule(m, opts('good'));
  assert.equal(r.runs, 2);
  assert.equal(r.sha256, m.package.sha256);
  assert.equal(r.size, m.package.size);
  assert.deepEqual(r.report.draft, []);
  assert.equal(r.report.source.commit, commit);
  const file = keep(join(tmp, 'kept'), m, r);
  assert.ok(readFileSync(file).equals(r.bytes));
  assert.equal(JSON.parse(readFileSync(join(dirname(file), 'build.json'), 'utf8')).sha256, m.package.sha256);
});

test('a build that is not reproducible fails, naming the files that differ', () => {
  assert.throws(() => buildModule(pinned(), opts('nondet', { env: { ...process.env, FIXTURE_NONDET: '1' } })), /not reproducible: build 2 differs from build 1 \(FILES\.sha256, engine\/Lapin\.Fixture\.dll\)/);
});

test('a package that is not what its source builds fails; --no-compare gives the values for a new version', () => {
  const m = pinned();
  const other = { ...m, package: { ...m.package, sha256: 'b'.repeat(64) } };
  assert.throws(() => buildModule(other, opts('mismatch', { runs: 1 })), new RegExp(`builds a package of ${m.package.size} bytes, sha256 ${m.package.sha256}; the manifest names`));
  const r = buildModule(other, opts('nocompare', { runs: 1, compare: false }));
  assert.equal(r.sha256, m.package.sha256);
});

test('the pinned commits: lapin-pro at another commit, a tag elsewhere, a commit the source does not have', () => {
  assert.throws(() => buildModule(pinned({ lapinPro: 'e'.repeat(40) }), opts('pro')), /the lapin-pro checkout .* is at [0-9a-f]{40}, package\.source\.lapinPro is e{40}/);
  assert.throws(() => buildModule(pinned({ tag: 'v9.9.9' }), opts('tag')), /the tag v9\.9\.9 points at nothing/);
  assert.throws(() => buildModule(pinned({ commit: 'f'.repeat(40) }), opts('tagged')), /the tag v1\.0\.0 points at [0-9a-f]{40}, package\.source\.commit is f{40}/);
  assert.throws(() => buildModule(pinned({ commit: 'f'.repeat(40), tag: undefined }), opts('commit')), /commit f{40} could not be fetched/);
  write(join(pro, 'README.md'), 'changed\n');
  try { assert.throws(() => buildModule(pinned(), opts('dirty')), /has changed files/); }
  finally { git(pro, 'checkout', '--', 'README.md'); }
});

test('a module whose package is broken, or that is not a module, is refused before anything is built', () => {
  assert.throws(() => buildModule({ ...pinned(), package: { ...pinned().package, source: undefined } }, opts('nosource')), /names its source/);
  assert.throws(() => buildModule({ ...pinned(), kind: 'hatches' }, opts('kind')), /not an extension module/);
});

test('the token goes to git through its environment only, never to the build; the build gets a fixed time zone and date', () => {
  const g = gitEnv({ MODULE_SOURCE_TOKEN: 'tok', PATH: '/bin' });
  assert.equal(g.GIT_CONFIG_KEY_0, 'http.https://github.com/.extraheader');
  assert.equal(g.GIT_CONFIG_VALUE_0, `AUTHORIZATION: basic ${Buffer.from('x-access-token:tok').toString('base64')}`);
  assert.equal(gitEnv({ PATH: '/bin' }).GIT_CONFIG_COUNT, undefined);
  const b = buildEnv(g, 1700000000);
  assert.equal(b.MODULE_SOURCE_TOKEN, undefined);
  assert.ok(!Object.keys(b).some((k) => k.startsWith('GIT_CONFIG_')));
  assert.equal(b.TZ, 'UTC');
  assert.equal(b.SOURCE_DATE_EPOCH, '1700000000');
});

test('the toolchain: the pinned .NET SDK and Node', () => {
  const m = pinned();
  assert.deepEqual(toolchainProblems(m, { dotnet: '10.0.300', node: '22.22.3' }), []);
  assert.deepEqual(toolchainProblems({ ...m, package: { ...m.package, source: { ...m.package.source, node: '22.22.3' } } }, { dotnet: '10.0.300', node: '22.22.3' }), []);
  assert.match(toolchainProblems(m, { dotnet: '10.0.100', node: '22.1.0' })[0], /\.NET SDK here is 10\.0\.100, package\.source\.dotnet is 10\.0\.300/);
  assert.match(toolchainProblems(m, { dotnet: '10.0.300', node: '24.0.0' })[0], /Node here is 24\.0\.0/);
  assert.match(toolchainProblems(m, { dotnet: '10.0.300', node: '220.1.0' })[0], /Node here is 220/);
});

test('packageDiff names what differs between two packages', () => {
  const a = modulePackage(base).bytes, b = modulePackage(base, { license: 'other\n' }).bytes;
  assert.deepEqual(packageDiff(a, b), ['FILES.sha256', 'LICENSE.txt']);
});
