// An extension module's package, a .lapinext (lapin-pro: docs/plan-extension-modules.md §1.1), checked before it is listed:
// a zip read here (no dependency), its paths (no zip slip, no links, no duplicates), its sizes (the package and what it
// unpacks to), and its layout:
//
//   manifest.json            the catalogue's manifest, without its package field (the zip cannot name its own SHA-256)
//   module.json              the engine module's manifest (with engine): id, name, assembly, contract, requires
//   engine/<name>.dll        managed assemblies only (IL only, any CPU, no ReadyToRun code); .pdb (portable) beside them,
//                            and Lapin.catalogue.json
//   ui/plugin.js             one ES module importing nothing (with ui)
//   ui/plugin.css            with ui.css: every selector names a class of the module's own (its module id, then -)
//   ui/i18n/<lang>.json      one phrase table per language of Lapin's interface besides English
//   LICENSE.txt              the licence text; the EULA's file beside it when the manifest names one
//   FILES.sha256             one line per other file: "<sha256> <size> <path>", each hash and size matching
//
// Native code is refused wherever it is and whatever it is called (ELF, Mach-O, a PE with no CLI header or with native
// code in it). Node 22, no dependencies.
import { inflateRawSync } from 'node:zlib';
import { CONTRACT, MAX_PACKAGE, moduleIdOf, PACKAGE_NAME, RESERVED_ROOT, sha256, UI_LANGUAGES } from './lib.mjs';

/** What a package may unpack to, all its files together, and how many entries it may have. */
export const MAX_UNPACKED = 4 * MAX_PACKAGE;
export const MAX_ENTRIES = 2000;

const ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

// ------------------------------------------------------------ CRC-32 (zip's, IEEE 802.3)

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ------------------------------------------------------------ the zip

/** Why a path in the zip is refused, or null. A directory entry ends with /. */
export function pathProblem(name) {
  if (!name) return 'an entry has no name';
  if (name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').some((s) => s === '..' || s === '.')) return `${JSON.stringify(name)} points outside the package (zip slip)`;
  const parts = name.endsWith('/') ? name.slice(0, -1).split('/') : name.split('/');
  if (parts.some((s) => !PACKAGE_NAME.test(s))) return `${JSON.stringify(name)} is not an allowed name (letters, digits, dots, dashes and underscores)`;
  return null;
}

/**
 * The files of a zip, checked as it is read: a Map of path → bytes (directories left out). Throws a sentence for what is
 * refused: not a zip, zip64, several disks, encryption, a method other than store and deflate, a link, a path outside the
 * package, a duplicate, overlapping entries, a size or CRC that does not match, more than the limits.
 */
export function readZip(bytes, { maxPackage = MAX_PACKAGE, maxUnpacked = MAX_UNPACKED, maxEntries = MAX_ENTRIES } = {}) {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length > maxPackage) throw new Error(`the package is ${b.length} bytes, more than an extension may be (${maxPackage})`);
  if (b.length < 22) throw new Error('not a zip');
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip (no end of central directory)');
  const disk = b.readUInt16LE(eocd + 4), cdDisk = b.readUInt16LE(eocd + 6), onDisk = b.readUInt16LE(eocd + 8), count = b.readUInt16LE(eocd + 10);
  const cdSize = b.readUInt32LE(eocd + 12), cdOffset = b.readUInt32LE(eocd + 16), commentLen = b.readUInt16LE(eocd + 20);
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error('a zip64 package is refused');
  if (disk !== 0 || cdDisk !== 0 || onDisk !== count) throw new Error('a package on several disks is refused');
  if (eocd + 22 + commentLen !== b.length) throw new Error('the zip has bytes after its end');
  if (cdOffset + cdSize > eocd) throw new Error('the zip\'s central directory is out of the file');
  if (count > maxEntries) throw new Error(`the package has ${count} entries, more than ${maxEntries}`);

  const files = new Map(), seen = new Set(), ranges = [];
  let p = cdOffset, total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > cdOffset + cdSize || b.readUInt32LE(p) !== 0x02014b50) throw new Error('the zip\'s central directory is damaged');
    const madeBy = b.readUInt16LE(p + 4), flags = b.readUInt16LE(p + 8), method = b.readUInt16LE(p + 10), crc = b.readUInt32LE(p + 16);
    const csize = b.readUInt32LE(p + 20), usize = b.readUInt32LE(p + 24), nameLen = b.readUInt16LE(p + 28), extraLen = b.readUInt16LE(p + 30), commentL = b.readUInt16LE(p + 32);
    const attrs = b.readUInt32LE(p + 38), local = b.readUInt32LE(p + 42);
    if (p + 46 + nameLen + extraLen + commentL > cdOffset + cdSize) throw new Error('the zip\'s central directory is damaged');
    let name;
    try { name = new TextDecoder('utf-8', { fatal: true }).decode(b.subarray(p + 46, p + 46 + nameLen)); } catch { throw new Error('an entry\'s name is not UTF-8'); }
    p += 46 + nameLen + extraLen + commentL;
    const bad = pathProblem(name);
    if (bad) throw new Error(bad);
    if (csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff) throw new Error('a zip64 package is refused');
    if (flags & 0x41) throw new Error(`${name} is encrypted`);
    if (method !== 0 && method !== 8) throw new Error(`${name} is compressed with method ${method} (store or deflate only)`);
    const type = (attrs >>> 16) & 0o170000;
    if (madeBy >>> 8 === 3 && type === 0o120000) throw new Error(`${name} is a symbolic link`);
    if (madeBy >>> 8 === 3 && type !== 0 && type !== 0o100000 && type !== 0o040000) throw new Error(`${name} is not a plain file`);
    const key = name.toLowerCase();
    if (seen.has(key)) throw new Error(`${name} is in the package twice`);
    seen.add(key);
    total += usize;
    if (total > maxUnpacked) throw new Error(`the package unpacks to more than ${maxUnpacked} bytes`);
    if (local + 30 > cdOffset || b.readUInt32LE(local) !== 0x04034b50) throw new Error(`${name}: its local header is missing`);
    const ln = b.readUInt16LE(local + 26), le = b.readUInt16LE(local + 28);
    if (b.subarray(local + 30, local + 30 + ln).toString('latin1') !== b.subarray(p - nameLen - extraLen - commentL, p - extraLen - commentL).toString('latin1')) throw new Error(`${name}: its local header names another file`);
    const start = local + 30 + ln + le, end = start + csize;
    if (end > cdOffset) throw new Error(`${name}: its data runs past the entries`);
    ranges.push([local, end, name]);
    if (name.endsWith('/')) { if (usize !== 0) throw new Error(`${name}: a folder with data`); continue; }
    const raw = b.subarray(start, end);
    let data;
    if (method === 0) {
      if (csize !== usize) throw new Error(`${name}: its stored size does not match`);
      data = raw;
    } else {
      try { data = inflateRawSync(raw, { maxOutputLength: Math.max(usize, 1) }); } catch { throw new Error(`${name}: it does not inflate to the size it declares`); }
    }
    if (data.length !== usize) throw new Error(`${name}: it inflates to ${data.length} bytes, it declares ${usize}`);
    if (crc32(data) !== crc) throw new Error(`${name}: its CRC-32 does not match`);
    files.set(name, Buffer.from(data));
  }
  ranges.sort((x, y) => x[0] - y[0]);
  for (let i = 1; i < ranges.length; i++) if (ranges[i][0] < ranges[i - 1][1]) throw new Error(`${ranges[i][2]} overlaps ${ranges[i - 1][2]} in the zip`);
  return files;
}

// ------------------------------------------------------------ native code

/** What native code a file is, by its first bytes (whatever its name), or null. */
export function nativeMagic(bytes) {
  if (bytes.length < 4) return null;
  const m = bytes.readUInt32BE(0);
  if (m === 0x7f454c46) return 'an ELF binary';
  if (m === 0xfeedface || m === 0xfeedfacf || m === 0xcefaedfe || m === 0xcffaedfe) return 'a Mach-O binary';
  if (m === 0xcafebabe || m === 0xbebafeca) return 'a universal (fat) binary';
  if (m === 0x0061736d) return 'WebAssembly';
  return null;
}
const NATIVE_NAME = /\.(?:dylib|so(?:\.\d+)*|exe|node|a|lib|jnilib|bundle|o|sys|wasm)$/i;

/**
 * Whether a .dll is a managed assembly Lapin loads: a PE32 for any CPU with a CLI header that says IL only, not 32-bit only,
 * no native entry point and no precompiled (ReadyToRun) code. Null when it is; else why not.
 */
export function managedProblem(b) {
  try {
    if (b.length < 0x40 || b[0] !== 0x4d || b[1] !== 0x5a) return 'not a PE file';
    const pe = b.readUInt32LE(0x3c);
    if (b.readUInt32BE(pe) !== 0x50450000) return 'not a PE file';
    const machine = b.readUInt16LE(pe + 4), sections = b.readUInt16LE(pe + 6), optSize = b.readUInt16LE(pe + 20);
    const opt = pe + 24, magic = b.readUInt16LE(opt);
    if (magic !== 0x10b && magic !== 0x20b) return 'not a PE file';
    const nDirs = b.readUInt32LE(opt + (magic === 0x10b ? 92 : 108)), dirs = opt + (magic === 0x10b ? 96 : 112);
    const clrRva = nDirs > 14 ? b.readUInt32LE(dirs + 14 * 8) : 0, clrSize = nDirs > 14 ? b.readUInt32LE(dirs + 14 * 8 + 4) : 0;
    if (!clrRva || clrSize < 72) return 'a native library (no CLI header): native code is refused';
    if (magic !== 0x10b || machine !== 0x14c) return 'built for one processor (or precompiled): Lapin takes assemblies built for any CPU';
    const table = opt + optSize;
    let at = -1;
    for (let i = 0; i < sections; i++) {
      const s = table + i * 40, vsize = b.readUInt32LE(s + 8), va = b.readUInt32LE(s + 12), raw = b.readUInt32LE(s + 16), ptr = b.readUInt32LE(s + 20);
      if (clrRva >= va && clrRva + 72 <= va + Math.max(vsize, raw)) { at = ptr + (clrRva - va); break; }
    }
    if (at < 0 || at + 72 > b.length) return 'its CLI header is outside the file';
    const flags = b.readUInt32LE(at + 16);
    if (!(flags & 0x1)) return 'a mixed-mode assembly (native code in it): refused';
    if (flags & 0x2) return 'a 32-bit-only assembly: Lapin takes assemblies built for any CPU';
    if (flags & 0x4 || flags & 0x10) return 'precompiled native code (ReadyToRun or a native entry point): refused';
    if (b.readUInt32LE(at + 64) || b.readUInt32LE(at + 68)) return 'precompiled native code (ReadyToRun): refused';
    return null;
  } catch { return 'not a valid PE file'; }
}

// ------------------------------------------------------------ the plug-in's CSS and JS

/**
 * Selectors of a style sheet that are not the module's own: each selector must name a class, and every class it names must be
 * the module id or start with it and a dash. @import is refused (a plug-in loads nothing). Returns the problems.
 */
export function cssProblems(css, prefix) {
  const out = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
  if (/@import\b/i.test(text)) out.push('ui/plugin.css imports another style sheet');
  const own = (c) => c === prefix || c.startsWith(`${prefix}-`);
  const NESTING = /^@(?:media|supports|container|layer|document)\b/i;
  // Walk the blocks: a prelude before { is a selector list unless it is an at-rule; at-rules that hold rules are entered.
  const stack = []; // each: 'rules' (holds rules) or 'decls' (declarations) or 'skip' (@keyframes, @font-face…)
  let prelude = '';
  for (const ch of text) {
    if (ch === '{') {
      const p = prelude.trim(); prelude = '';
      const inside = stack.at(-1);
      if (inside === 'decls' || inside === 'skip') { stack.push('skip'); continue; }
      if (p.startsWith('@')) { stack.push(NESTING.test(p) ? 'rules' : 'skip'); continue; }
      for (const sel of p.split(',').map((s) => s.trim()).filter(Boolean)) {
        const classes = [...sel.replace(/\[[^\]]*\]/g, '').matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]);
        if (!classes.length) out.push(`ui/plugin.css: the selector ${JSON.stringify(sel)} names no class of its own (${prefix}-…)`);
        else for (const c of classes) if (!own(c)) out.push(`ui/plugin.css: .${c} does not start with ${prefix}-`);
      }
      stack.push('decls');
    } else if (ch === '}') { stack.pop(); prelude = ''; }
    else if (ch === ';' && stack.at(-1) !== 'decls') prelude = '';
    else prelude += ch;
  }
  return out;
}

/** What a plug-in imports, which it may not: it reads the host's libraries from globalThis.__lapin (plan §3.2). */
export function jsProblems(js) {
  const out = [];
  if (/(?:^|[;\s})])import\s*(?:[\w$*{][^;]*?\bfrom\s*)?["'`]/m.test(js) || /(?:^|[;\s}])export\s*(?:\*|\{[^}]*\})\s*from\s*["'`]/m.test(js)) out.push('ui/plugin.js imports a module: a plug-in is one file and reads the host\'s libraries from __lapin');
  if (/\bimport\s*\(/.test(js)) out.push('ui/plugin.js loads code at run time (import()): a plug-in is one file');
  return out;
}

// ------------------------------------------------------------ the layout

const utf8 = (b) => new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^\uFEFF/, '');
const canon = (v) => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
const withoutPackage = (m) => { const { package: _p, ...rest } = m ?? {}; return JSON.stringify(canon(rest)); };

/** Where a file may be in the package of this manifest: null when it may, else why not. */
function placeProblem(path, m) {
  const parts = path.split('/');
  if (parts.length === 1) {
    if (path === 'module.json') return m.engine ? null : 'module.json goes with an engine half (engine in the manifest)';
    if (RESERVED_ROOT.includes(path) || path === m.eula?.file) return null;
  } else if (parts[0] === 'engine' && parts.length === 2) {
    if (!m.engine) return 'engine/ goes with an engine half (engine in the manifest)';
    if (/\.(?:dll|pdb)$/i.test(parts[1]) || parts[1] === 'Lapin.catalogue.json') return null;
  } else if (parts[0] === 'ui') {
    if (!m.ui) return 'ui/ goes with an interface half (ui in the manifest)';
    if (path === 'ui/plugin.js') return null;
    if (path === 'ui/plugin.css') return m.ui.css ? null : 'ui/plugin.css is there but the manifest says no css';
    if (parts.length === 3 && parts[1] === 'i18n' && UI_LANGUAGES.some((l) => parts[2] === `${l}.json`)) return null;
  }
  if (NATIVE_NAME.test(path)) return 'a native library: native code is refused';
  return 'not in the layout of an extension module';
}

/**
 * What is wrong with an extension module's package for its manifest (the catalogue's: its id, halves, contract, sdk, EULA);
 * none: a good one. Problems with the zip itself come back alone (nothing else can be read then).
 */
export function lapinextProblems(bytes, m, limits) {
  let files;
  try { files = readZip(bytes, limits); } catch (e) { return [e.message]; }
  const e = [];
  const moduleId = moduleIdOf(m.id);
  for (const [path, data] of files) {
    const place = placeProblem(path, m);
    if (place) e.push(`${path}: ${place}`);
    const magic = nativeMagic(data);
    if (magic) e.push(`${path} is ${magic}: native code is refused`);
    else if (/\.dll$/i.test(path) && !place) { const why = managedProblem(data); if (why) e.push(`${path} is ${why}`); }
    else if (!/\.dll$/i.test(path) && data.length >= 2 && data[0] === 0x4d && data[1] === 0x5a) e.push(`${path} is a Windows executable: refused`);
    if (/\.pdb$/i.test(path) && !place && data.subarray(0, 4).toString('latin1') !== 'BSJB') e.push(`${path} is not a portable PDB`);
  }
  const text = (path, what) => {
    const d = files.get(path);
    if (!d) { e.push(`${path} is missing: ${what}`); return null; }
    try { const t = utf8(d); if (!t.trim()) { e.push(`${path} is empty`); return null; } return t; } catch { e.push(`${path} is not UTF-8 text`); return null; }
  };
  const json = (path, what) => { const t = text(path, what); if (t === null) return null; try { return JSON.parse(t); } catch { e.push(`${path} is not JSON`); return null; } };

  const inner = json('manifest.json', 'the manifest, as the catalogue has it');
  if (inner && withoutPackage(inner) !== withoutPackage(m)) e.push('manifest.json is not the catalogue\'s manifest (they may differ in package only)');
  text('LICENSE.txt', 'the licence text, shown at install');
  if (m.eula) text(m.eula.file, 'the EULA the manifest names');

  if (m.engine) {
    const mj = json('module.json', 'the engine module\'s manifest');
    if (mj) {
      if (typeof mj !== 'object' || Array.isArray(mj)) e.push('module.json is not a JSON object');
      else {
        if (mj.id !== moduleId) e.push(`module.json's id is ${JSON.stringify(mj.id)}; it must be ${JSON.stringify(moduleId)} (the extension id's last part)`);
        if (typeof mj.name !== 'string' || !mj.name.trim()) e.push('module.json has no name');
        if (mj.assembly !== m.engine.assembly) e.push(`module.json's assembly is ${JSON.stringify(mj.assembly)}, the manifest's engine.assembly ${JSON.stringify(m.engine.assembly)}`);
        if (mj.contract !== m.contract || typeof mj.contract !== 'string' || !CONTRACT.test(mj.contract)) e.push(`module.json's contract must be the manifest's (${m.contract})`);
        const r = mj.requires;
        const okReq = r === undefined || (Array.isArray(r) && r.every((x) => typeof x === 'string' && ID.test(x))) || (r && typeof r === 'object' && !Array.isArray(r) && Object.entries(r).every(([k, v]) => ID.test(k) && typeof v === 'string' && v.trim()));
        if (!okReq) e.push('module.json\'s requires must be module ids, or { id: "^1" } with each one\'s api range');
      }
    }
    if (!files.has(`engine/${m.engine.assembly}`)) e.push(`engine/${m.engine.assembly} is missing: the assembly the manifest names`);
    if (files.has('engine/Lapin.catalogue.json')) json('engine/Lapin.catalogue.json', '');
  }

  if (m.ui) {
    const js = text('ui/plugin.js', 'the interface plug-in');
    if (js !== null) e.push(...jsProblems(js));
    if (m.ui.css) { const css = text('ui/plugin.css', 'the plug-in\'s styles (ui.css is true)'); if (css !== null) e.push(...cssProblems(css, moduleId)); }
    for (const lang of UI_LANGUAGES) {
      const t = json(`ui/i18n/${lang}.json`, `the phrase table for ${lang} (one per language of Lapin's interface)`);
      if (!t) continue;
      const okPhrases = t && typeof t === 'object' && !Array.isArray(t) && t.phrases && typeof t.phrases === 'object' && !Array.isArray(t.phrases) && Object.values(t.phrases).every((v) => typeof v === 'string');
      const okPatterns = t?.patterns === undefined || (Array.isArray(t.patterns) && t.patterns.every((x) => Array.isArray(x) && x.length === 2 && x.every((s) => typeof s === 'string') && (() => { try { new RegExp(x[0]); return true; } catch { return false; } })()));
      const okKeys = t && typeof t === 'object' && Object.keys(t).every((k) => k === 'phrases' || k === 'patterns');
      if (!okPhrases || !okPatterns || !okKeys) e.push(`ui/i18n/${lang}.json must be { phrases: { English: translation }, patterns?: [[regex, template]] }`);
    }
  }

  const list = text('FILES.sha256', 'every file\'s SHA-256 and size');
  if (list !== null) {
    const listed = new Map();
    const lines = list.endsWith('\n') ? list.slice(0, -1).split('\n') : list.split('\n');
    for (const line of lines) {
      const x = /^([0-9a-f]{64}) (\d+) (\S+)$/.exec(line);
      if (!x) { e.push(`FILES.sha256: ${JSON.stringify(line)} is not "<sha256> <size> <path>"`); continue; }
      if (listed.has(x[3])) e.push(`FILES.sha256 lists ${x[3]} twice`);
      listed.set(x[3], { hash: x[1], size: +x[2] });
    }
    for (const [path, { hash, size }] of listed) {
      const d = files.get(path);
      if (path === 'FILES.sha256') e.push('FILES.sha256 lists itself');
      else if (!d) e.push(`FILES.sha256 lists ${path}, which is not in the package`);
      else if (d.length !== size) e.push(`${path} is ${d.length} bytes, FILES.sha256 says ${size}`);
      else if (sha256(d) !== hash) e.push(`${path}: its SHA-256 is not the one FILES.sha256 says`);
    }
    for (const path of files.keys()) if (path !== 'FILES.sha256' && !listed.has(path)) e.push(`${path} is not listed in FILES.sha256`);
  }
  return e;
}

/** Checks an extension module's package; throws its problems as one sentence. Returns what it holds, for validate.mjs to print. */
export function checkLapinext(bytes, m) {
  const e = lapinextProblems(bytes, m);
  if (e.length) throw new Error(e.join('; '));
  const files = readZip(bytes);
  const dlls = [...files.keys()].filter((f) => /^engine\/.*\.dll$/i.test(f)).map((f) => f.slice(7));
  return [...(m.engine ? [`engine ${m.engine.assembly}${dlls.length > 1 ? ` (+${dlls.length - 1} dll)` : ''}, contract ${m.contract}`] : []), ...(m.ui ? [`interface, sdk ${m.sdk}, ${UI_LANGUAGES.length} phrase tables`] : [])];
}

/**
 * What the index says of a checked module package (package.module, set by publish.mjs): the modules it needs with the api
 * range of each (module.json's requires; a bare id, or the manifest's requires for an interface half only, is "*"), how many
 * files it holds and what they unpack to, and that it runs on the desktop app only.
 */
export function packageModuleInfo(bytes, m) {
  const files = readZip(bytes);
  let req = m.requires ?? [];
  if (m.engine && files.has('module.json')) req = JSON.parse(utf8(files.get('module.json'))).requires ?? [];
  const requires = Array.isArray(req) ? Object.fromEntries(req.map((r) => [r, '*'])) : { ...req };
  let unpacked = 0;
  for (const d of files.values()) unpacked += d.length;
  return { requires: Object.fromEntries(Object.entries(requires).sort(([a], [b]) => (a < b ? -1 : 1))), files: files.size, unpacked, desktopOnly: true };
}

/** The texts a module package carries for its store page: its licence (LICENSE.txt) and its EULA (the manifest's eula.file). */
export function moduleTexts(bytes, m) {
  const files = readZip(bytes);
  const read = (p) => (p && files.has(p) ? utf8(files.get(p)) : null);
  return { license: read('LICENSE.txt'), eula: read(m.eula?.file) };
}

/** The FILES.sha256 text for files (path → bytes), as a module's build writes it: sorted by path. */
export function filesList(files) {
  return [...files].filter(([p]) => p !== 'FILES.sha256').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([p, d]) => `${sha256(d)} ${d.length} ${p}\n`).join('');
}
