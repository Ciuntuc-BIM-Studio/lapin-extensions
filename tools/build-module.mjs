#!/usr/bin/env node
// The reproducible build of an extension module (lapin-pro docs/plan-extension-modules.md §4.1, stage S6): its package
// rebuilt from the source its catalogue manifest pins (package.source), twice, each time from a fresh checkout in its own
// folder, and checked:
//   - the two builds are the same bytes (else it is not reproducible: the files that differ are named);
//   - the package passes lapinext.mjs (its layout, every file against FILES.sha256 and no file more, no native code);
//   - it is the package the manifest names (package.sha256 and size), so what the store signs is what its source builds.
// Any of these failing fails the build. The store key is never read here, and nothing is signed: signing stays on the
// maintainer's computer (tools/publish.mjs). The built package is kept in dist/modules/<id>/<version>/<file> with build.json
// beside it, which publish.mjs takes instead of downloading the package.
//
// The build contract a module's source repository keeps (planning-plus's does):
//   setup.mjs                optional, run first with LAPIN_PRO=<lapin-pro checkout> (links its node_modules and the kit)
//   scripts/pack.mjs         node scripts/pack.mjs --lapin-pro <checkout> --out <dir> writes <dir>/<contents.file>,
//                            deterministically (dotnet -p:Deterministic=true -p:ContinuousIntegrationBuild=true, a zip with
//                            fixed dates and order); it must never sign with the store key
//
//   node tools/build-module.mjs [--only <id>[,<id>…]]   every module manifest in extensions/ (or those)
//     --lapin-pro <checkout>   build against this lapin-pro checkout (its HEAD must be package.source.lapinPro, its tracked
//                              files unchanged) instead of cloning it and running pnpm install
//     --source <path|url>      clone the source from here instead of package.source.repo (a local copy); the commit must match
//     --out <dir>              where the checked package goes (default dist/modules)
//     --work <dir>             the build folders (default a temporary folder, removed after unless --keep)
//     --runs <n>               builds compared (default 2)
//     --no-compare             not compared with the manifest's package (a new version: prints its sha256 and size)
//     --any-toolchain          the .NET SDK and Node versions not checked against package.source (tests, a first try)
//     --allow-dirty            a --lapin-pro checkout with changed tracked files accepted (never for a real check)
//     --plan                   print the GitHub Actions matrix ({ include: [{ id, dotnet, node }] }) of those modules, and exit
// A private source repository is read with MODULE_SOURCE_TOKEN (a read-only token, given to git through its environment,
// never on a command line and never to the build itself). Node 22, git; dotnet and pnpm as the module needs.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkLapinext, readZip } from './lapinext.mjs';
import { catalogueProblems, LAPIN_PRO_REPO, placeholdersOf, sha256, validateManifest } from './lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The environment git runs with: the token, when given, as an http header for github.com (never in argv or a remote URL). */
export function gitEnv(env = process.env) {
  const out = { ...env, GIT_TERMINAL_PROMPT: '0' };
  const token = env.MODULE_SOURCE_TOKEN;
  if (token) {
    const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
    const n = Number(env.GIT_CONFIG_COUNT ?? 0);
    Object.assign(out, { GIT_CONFIG_COUNT: String(n + 1), [`GIT_CONFIG_KEY_${n}`]: 'http.https://github.com/.extraheader', [`GIT_CONFIG_VALUE_${n}`]: `AUTHORIZATION: basic ${basic}` });
  }
  return out;
}

/** The environment a build runs with: no token, no git configuration of ours, a fixed time zone and the commit's date. */
export function buildEnv(env, epoch) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (k !== 'MODULE_SOURCE_TOKEN' && !k.startsWith('GIT_CONFIG_')) out[k] = v;
  return { ...out, TZ: 'UTC', SOURCE_DATE_EPOCH: String(epoch), DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1' };
}

const git = (args, cwd, env) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/**
 * A fresh checkout of `commit` from `url` in `dir`: only that commit fetched where the server allows it, else the whole
 * history, then checked out detached and its HEAD verified.
 */
export function checkout(url, commit, dir, env) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  git(['init', '-q'], dir, env);
  git(['remote', 'add', 'origin', url], dir, env);
  try { git(['fetch', '-q', '--depth', '1', 'origin', commit], dir, env); git(['checkout', '-q', '--detach', 'FETCH_HEAD'], dir, env); }
  catch {
    try { git(['fetch', '-q', 'origin'], dir, env); git(['checkout', '-q', '--detach', commit], dir, env); }
    catch (e) { throw new Error(`${url}: commit ${commit} could not be fetched (${String(e.stderr ?? e.message).trim().split('\n').at(-1)})`); }
  }
  const head = git(['rev-parse', 'HEAD'], dir, env);
  if (head !== commit) throw new Error(`${url}: checked out ${head}, not ${commit}`);
  return dir;
}

/** Whether `tag` at `url` points at `commit` (the peeled commit of an annotated tag). */
export function tagCommit(url, tag, env) {
  const out = git(['ls-remote', url, `refs/tags/${tag}`, `refs/tags/${tag}^{}`], undefined, env);
  const lines = out.split('\n').filter(Boolean).map((l) => l.split(/\s+/));
  const peeled = lines.find(([, ref]) => ref.endsWith('^{}')) ?? lines[0];
  return peeled ? peeled[0] : null;
}

/** The toolchain problems: the .NET SDK (for an engine half) and Node must be package.source's. */
export function toolchainProblems(m, { dotnet = undefined, node = process.versions.node } = {}) {
  const s = m.package.source, e = [];
  if (m.engine) {
    let have = dotnet;
    if (have === undefined) { const r = spawnSync('dotnet', ['--version'], { encoding: 'utf8' }); have = r.status === 0 ? r.stdout.trim() : null; }
    if (have !== s.dotnet) e.push(`the .NET SDK here is ${have ?? 'missing'}, package.source.dotnet is ${s.dotnet}`);
  }
  if (!(node === s.node || node.startsWith(`${s.node}.`))) e.push(`Node here is ${node}, package.source.node is ${s.node}`);
  return e;
}

/** Which files of two packages differ, by their FILES.sha256 and the zips' entries. */
export function packageDiff(a, b) {
  try {
    const x = readZip(a), y = readZip(b);
    const paths = [...new Set([...x.keys(), ...y.keys()])].sort();
    const differ = paths.filter((p) => !x.has(p) || !y.has(p) || sha256(x.get(p)) !== sha256(y.get(p)));
    return differ.length ? differ : ['(the same files, zipped differently: entry order, dates or compression)'];
  } catch (e) { return [`(not readable as zips: ${e.message})`]; }
}

const say = (log, s) => log?.(s);

/**
 * The reproducible build of one module manifest `m`. Returns { bytes, sha256, size, runs, report } or throws a sentence.
 * Options: work (folder), lapinPro (an existing checkout) or else cloned from package.source.lapinProRepo, source (a local
 * path or URL to clone instead of package.source.repo), runs, compare, anyToolchain, allowDirty, env, log, install (the
 * lapin-pro install command, default pnpm install --frozen-lockfile).
 */
export function buildModule(m, { work, lapinPro, source, runs = 2, compare = true, anyToolchain = false, allowDirty = false, env = process.env, log, install = ['pnpm', ['install', '--frozen-lockfile']] } = {}) {
  const errs = [...validateManifest(m), ...catalogueProblems(m)];
  if (m.kind !== 'module') errs.unshift(`${m.id} is a ${m.kind}, not an extension module`);
  if (errs.length) throw new Error(`${m.id}: ${errs[0]}`);
  const s = m.package.source;
  if (!anyToolchain) { const t = toolchainProblems(m); if (t.length) throw new Error(`${m.id}: ${t.join('; ')} (the build must use the pinned toolchain)`); }
  const genv = gitEnv(env);
  mkdirSync(work, { recursive: true });

  // lapin-pro: the checkout given (at the pinned commit, unchanged), or cloned at it and installed.
  let pro;
  if (lapinPro) {
    pro = resolve(lapinPro);
    const head = git(['rev-parse', 'HEAD'], pro, genv);
    if (head !== s.lapinPro) throw new Error(`${m.id}: the lapin-pro checkout ${pro} is at ${head}, package.source.lapinPro is ${s.lapinPro}`);
    const dirty = git(['status', '--porcelain', '--untracked-files=no'], pro, genv);
    if (dirty && !allowDirty) throw new Error(`${m.id}: the lapin-pro checkout ${pro} has changed files:\n${dirty}`);
  } else {
    pro = checkout(s.lapinProRepo ?? LAPIN_PRO_REPO, s.lapinPro, join(work, 'lapin-pro'), genv);
    say(log, `  lapin-pro ${s.lapinPro.slice(0, 12)}: installing (${install[0]} ${install[1].join(' ')})`);
    const r = spawnSync(install[0], install[1], { cwd: pro, env: { ...buildEnv(env, 0), CI: 'true' }, stdio: 'inherit' });
    if (r.status !== 0) throw new Error(`${m.id}: lapin-pro's install failed`);
  }

  const from = source ?? s.repo;
  if (s.tag) {
    const at = tagCommit(from, s.tag, genv);
    if (at !== s.commit) throw new Error(`${m.id}: the tag ${s.tag} points at ${at ?? 'nothing'}, package.source.commit is ${s.commit}`);
  }

  const built = [];
  for (let i = 1; i <= runs; i++) {
    const dir = checkout(from, s.commit, join(work, `source-${i}`), genv);
    const epoch = Number(git(['log', '-1', '--format=%ct', 'HEAD'], dir, genv));
    const benv = { ...buildEnv(env, epoch), LAPIN_PRO: pro };
    const out = join(work, `out-${i}`);
    rmSync(out, { recursive: true, force: true });
    say(log, `  build ${i}/${runs} in ${dir}`);
    if (existsSync(join(dir, 'setup.mjs'))) {
      const r = spawnSync(process.execPath, ['setup.mjs'], { cwd: dir, env: benv, stdio: log ? 'inherit' : 'pipe' });
      if (r.status !== 0) throw new Error(`${m.id}: its setup.mjs failed (build ${i})${r.stderr ? `: ${String(r.stderr).trim().split('\n').at(-1)}` : ''}`);
    }
    if (!existsSync(join(dir, 'scripts', 'pack.mjs'))) throw new Error(`${m.id}: its source has no scripts/pack.mjs (the build contract: tools/build-module.mjs)`);
    const r = spawnSync(process.execPath, [join('scripts', 'pack.mjs'), '--lapin-pro', pro, '--out', out], { cwd: dir, env: benv, stdio: log ? 'inherit' : 'pipe' });
    if (r.status !== 0) throw new Error(`${m.id}: scripts/pack.mjs failed (build ${i})${r.stderr ? `: ${String(r.stderr).trim().split('\n').at(-1)}` : ''}`);
    const file = join(out, m.contents.file);
    if (!existsSync(file)) throw new Error(`${m.id}: scripts/pack.mjs wrote no ${m.contents.file} (build ${i}; it wrote ${existsSync(out) ? readdirSync(out).join(', ') || 'nothing' : 'nothing'})`);
    built.push(readFileSync(file));
  }

  const [bytes] = built;
  for (let i = 1; i < built.length; i++) {
    if (!built[i].equals(bytes)) throw new Error(`${m.id}: not reproducible: build ${i + 1} differs from build 1 (${packageDiff(bytes, built[i]).join(', ')})`);
  }
  const items = checkLapinext(bytes, m);
  const hash = sha256(bytes);
  if (compare && (bytes.length !== m.package.size || hash !== m.package.sha256)) {
    throw new Error(`${m.id}: its source builds a package of ${bytes.length} bytes, sha256 ${hash}; the manifest names ${m.package.size} bytes, sha256 ${m.package.sha256}`);
  }
  const report = {
    format: 'lapin-module-build-1', id: m.id, version: m.version, file: m.contents.file,
    sha256: hash, size: bytes.length, runs, compared: compare, source: s, lapinProCheckout: lapinPro ? 'given' : 'cloned',
    toolchain: { node: process.versions.node, dotnet: m.engine ? (spawnSync('dotnet', ['--version'], { encoding: 'utf8' }).stdout ?? '').trim() || null : null },
    draft: placeholdersOf(m), holds: items,
  };
  return { bytes, sha256: hash, size: bytes.length, runs, report };
}

/** The module manifests in extensions/ (only those named, when given), each read and checked. */
export function moduleManifests(root, only) {
  const dir = join(root, 'extensions');
  return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && (!only || only.includes(d.name)))
    .map((d) => JSON.parse(readFileSync(join(dir, d.name, 'manifest.json'), 'utf8'))).filter((m) => m.kind === 'module');
}

/** The checked package kept for publish.mjs: <out>/<id>/<version>/<file> and build.json. */
export function keep(out, m, r) {
  const dir = join(out, m.id, m.version);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, m.contents.file), r.bytes);
  writeFileSync(join(dir, 'build.json'), JSON.stringify({ ...r.report, at: new Date().toISOString() }, null, 2) + '\n');
  return join(dir, m.contents.file);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2);
  const opt = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const only = opt('--only')?.split(',').map((x) => x.trim()).filter(Boolean);
  const list = moduleManifests(ROOT, only);
  if (argv.includes('--plan')) {
    console.log(JSON.stringify({ include: list.map((m) => ({ id: m.id, dotnet: m.package?.source?.dotnet ?? '', node: m.package?.source?.node ?? '22' })) }));
    process.exit(0);
  }
  if (!list.length) { console.log(`No extension module${only ? ` among ${only.join(', ')}` : ''}: nothing to build.`); process.exit(0); }
  const out = resolve(opt('--out') ?? join(ROOT, 'dist', 'modules'));
  const givenWork = opt('--work');
  let failed = 0;
  for (const m of list) {
    const work = givenWork ? resolve(givenWork, m.id) : mkdtempSync(join(tmpdir(), 'lapin-module-'));
    console.log(`${m.id} ${m.version}: building from ${m.package?.source?.repo ?? '?'} @ ${m.package?.source?.commit ?? '?'}`);
    try {
      const r = buildModule(m, {
        work, lapinPro: opt('--lapin-pro'), source: opt('--source'), runs: Number(opt('--runs') ?? 2),
        compare: !argv.includes('--no-compare'), anyToolchain: argv.includes('--any-toolchain'), allowDirty: argv.includes('--allow-dirty'), log: console.log,
      });
      const file = keep(out, m, r);
      const draft = r.report.draft.length ? `; a draft (PLACEHOLDER in ${r.report.draft.join(', ')}), never published as it is` : '';
      console.log(`✓ ${m.id} ${m.version}: ${r.runs} builds, the same ${r.size} bytes, sha256 ${r.sha256}${argv.includes('--no-compare') ? ' (not compared with the manifest)' : ', the manifest\'s package'}; FILES.sha256 and the layout checked → ${file}${draft}`);
    } catch (e) { failed++; console.error(`✗ ${e.message}`); }
    finally { if (!givenWork && !argv.includes('--keep')) rmSync(work, { recursive: true, force: true }); }
  }
  if (failed) { console.error(`${failed} module(s) failed.`); process.exit(1); }
}
