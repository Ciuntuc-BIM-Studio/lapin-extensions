// Fixtures shared by the tests of extension modules (build-module, publish, the store site): a managed PE file as the C#
// compiler writes one, a deterministic zip, and a good module package for a manifest. Tests only. Node 22, no dependencies.
import { deflateRawSync } from 'node:zlib';
import { crc32, filesList } from './lapinext.mjs';
import { sha256 } from './lib.mjs';

/** A PE file as the C# compiler writes one for any CPU: PE32, i386, a CLI header with the IL-only flag; `tag` changes its bytes. */
export function pe(tag = '') {
  const b = Buffer.alloc(0x400);
  b.write('MZ', 0, 'latin1'); b.writeUInt32LE(0x80, 0x3c); b.writeUInt32BE(0x50450000, 0x80);
  const coff = 0x84, optSize = 224;
  b.writeUInt16LE(0x14c, coff); b.writeUInt16LE(1, coff + 2); b.writeUInt16LE(optSize, coff + 16); b.writeUInt16LE(0x2102, coff + 18);
  const opt = 0x98;
  b.writeUInt16LE(0x10b, opt);
  b.writeUInt32LE(16, opt + 92);
  const dirs = opt + 96;
  b.writeUInt32LE(0x2008, dirs + 14 * 8); b.writeUInt32LE(72, dirs + 14 * 8 + 4);
  const sec = opt + optSize;
  b.write('.text', sec, 'latin1'); b.writeUInt32LE(0x200, sec + 8); b.writeUInt32LE(0x2000, sec + 12); b.writeUInt32LE(0x200, sec + 16); b.writeUInt32LE(0x200, sec + 20);
  const cor = 0x208;
  b.writeUInt32LE(72, cor); b.writeUInt16LE(2, cor + 4); b.writeUInt16LE(5, cor + 6); b.writeUInt32LE(0x1, cor + 16);
  b.write(tag.slice(0, 64), 0x300, 'latin1');
  return b;
}

/** A zip of path → bytes in path order, dated 1980-01-01, no extra fields: the same files give the same bytes. */
export function zip(files) {
  const entries = [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const locals = [], central = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const n = Buffer.from(name, 'utf8'), raw = Buffer.from(data);
    const deflated = deflateRawSync(raw, { level: 9 });
    const stored = deflated.length >= raw.length, body = stored ? raw : deflated, method = stored ? 0 : 8, crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(method, 8); lh.writeUInt16LE(0x21, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(method, 10); ch.writeUInt16LE(0x21, 14);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, n, body); central.push(ch, n);
    offset += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

export const COMMIT = 'c'.repeat(40);
export const LAPIN_PRO_COMMIT = 'd'.repeat(40);

/** A good module manifest (an engine half only, with a EULA), its package to be filled in. */
export const moduleManifest = (over = {}) => ({
  schema: 1, id: 'ro.ciuntucbimstudio.fixture-module', name: 'Fixture module', summary: 'A module for the tests.', version: '1.0.0',
  author: { name: 'Ciuntuc BIM Studio', github: 'Ciuntuc-BIM-Studio' }, license: 'LicenseRef-Fixture', lapin: '>=0.1.2000', kind: 'module',
  permissions: ['model.write', 'full'], requires: ['planning', 'cost'], engine: { assembly: 'Lapin.Fixture.dll' }, contract: '1.x',
  eula: { file: 'EULA.txt', version: '2026-11' }, contents: { file: 'fixture-module-1.0.0.lapinext' },
  package: {
    url: 'https://lapinbim.com/extensions/files/ro.ciuntucbimstudio.fixture-module/1.0.0/fixture-module-1.0.0.lapinext', sha256: 'a'.repeat(64), size: 1,
    source: { repo: 'https://github.com/Ciuntuc-BIM-Studio/fixture-module', commit: COMMIT, lapinPro: LAPIN_PRO_COMMIT, dotnet: '10.0.300', node: '22' },
  },
  ...over,
});

/** The files of a good package for `m` (path → bytes), FILES.sha256 among them. `texts` changes the licence and EULA. */
export function moduleFiles(m, { license = 'The fixture licence <b>terms</b>.\n', eula = 'The fixture EULA: you accept it.\n', tag = '' } = {}) {
  const { package: _p, ...inner } = m;
  const f = new Map([
    ['manifest.json', Buffer.from(JSON.stringify(inner, null, 2) + '\n')],
    ['module.json', Buffer.from(JSON.stringify({ id: m.id.slice(m.id.lastIndexOf('.') + 1), name: m.name, assembly: m.engine.assembly, contract: m.contract, requires: { planning: '^1', cost: '^1' } }, null, 2))],
    [`engine/${m.engine.assembly}`, pe(tag)],
    ['LICENSE.txt', Buffer.from(license)],
  ]);
  if (m.eula) f.set(m.eula.file, Buffer.from(eula));
  f.set('FILES.sha256', Buffer.from(filesList(f)));
  return f;
}

/** A good package for `m`, and `m` with its package's sha256 and size. */
export function modulePackage(m, opts) {
  const bytes = zip(moduleFiles(m, opts));
  return { bytes, manifest: { ...m, package: { ...m.package, sha256: sha256(bytes), size: bytes.length } } };
}
