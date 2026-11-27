// The store site built from an index into a temporary folder: npm test
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { authorSlug, buildSite, licenceMark, markdown } from './build.mjs';

const out = mkdtempSync(join(tmpdir(), 'lapin-store-site-'));
after(() => rmSync(out, { recursive: true, force: true }));

const base = (over) => ({
  schema: 1, version: '1.2.0', lapin: '>=0.1.900', languages: ['ro'],
  author: { name: 'Ciuntuc BIM Studio', github: 'Ciuntuc-BIM-Studio' },
  package: { url: 'https://example.org/a.lapinlib', sha256: 'b'.repeat(64), size: 2048, download: 'https://store.lapinbim.com/api/download/x/1.2.0' },
  ...over,
});
const index = {
  format: 'lapin-extensions-index', version: 1, extensions: [
    base({ id: 'ro.x.living', name: 'Living <script>alert(1)</script>', summary: 'Sofas & tables', kind: 'furniture', license: 'CC-BY-4.0', contents: { file: 'a.lapinlib', items: ['Sofa'] }, screenshots: ['https://example.org/shot.webp'], forum: 'https://forum.lapinbim.com/t/1' }),
    base({ id: 'ro.x.prices', name: 'Prețuri', summary: 'Indicative prices', kind: 'priceList', license: 'CC-BY-NC-4.0', indicative: true, contents: { file: 'p.lapinprices' }, author: { name: 'Ana Pop', forum: 'ana' } }),
    base({ id: 'ro.x.paid', name: 'Paid walls', summary: 'Sold', kind: 'types', license: 'LicenseRef-Ana-EULA', contents: { file: 't.lapintypes' }, author: { name: 'Ana Pop', forum: 'ana' },
      package: { url: 'https://store.lapinbim.com/api/licensed/ro.x.paid/1.2.0', sha256: 'c'.repeat(64), size: 900 },
      purchase: { provider: 'gumroad', productId: '42', checkoutUrl: 'https://ana.gumroad.com/l/x', terms: 'https://ana.example/terms', price: '29 EUR' } }),
    base({ id: 'ro.x.walls', name: 'Walls script', summary: 'Four walls', kind: 'script', license: 'GPL-3.0-only', permissions: ['model.write'], contents: { file: 'w.py' } }),
  ],
};
buildSite({ index, out, history: false, store: 'https://store.lapinbim.com/api/' });
const read = (p) => readFileSync(join(out, p), 'utf8');

test('the list: every extension, the kinds as filters, the non-commercial one marked', () => {
  const html = read('index.html');
  for (const id of ['ro.x.living', 'ro.x.prices', 'ro.x.walls']) assert.ok(html.includes(`data-extension="${id}"`), id);
  assert.ok(html.includes('data-filter-kind="furniture"') && html.includes('data-filter-kind="script"'));
  assert.ok(!html.includes('data-filter-kind="hatches"'), 'a kind with nothing is not offered');
  assert.match(html, /data-extension="ro.x.prices"[\s\S]*?data-licence="nc"/);
});

test('a manifest\'s text is escaped everywhere', () => {
  for (const p of ['index.html', 'extension/ro.x.living/index.html', 'authors/ciuntuc-bim-studio/index.html']) {
    const html = read(p);
    assert.ok(!html.includes('<script>alert(1)'), p);
    assert.ok(html.includes('Living &lt;script&gt;'), p);
  }
});

test("an extension's page: licence, versions, size, SHA-256, author, forum, screenshots, how to install, downloads", () => {
  const html = read('extension/ro.x.living/index.html');
  assert.ok(html.includes('https://spdx.org/licenses/CC-BY-4.0.html'));
  assert.ok(html.includes('data-licence="permissive"'));
  assert.ok(html.includes('Lapin &gt;=0.1.900'));
  assert.ok(html.includes('2 KB'));
  assert.ok(html.includes('b'.repeat(64)));
  assert.ok(html.includes('href="/authors/ciuntuc-bim-studio/"'));
  assert.ok(html.includes('https://forum.lapinbim.com/t/1'));
  assert.ok(html.includes('<img src="https://example.org/shot.webp"'));
  assert.ok(html.includes('File → Extensions…, search “Living &lt;script&gt;alert(1)&lt;/script&gt;”'));
  assert.ok(html.includes('href="https://store.lapinbim.com/api/download/x/1.2.0"'));
  assert.ok(html.includes('data-downloads="ro.x.living" data-stats="https://store.lapinbim.com/api/"'));
  const prices = read('extension/ro.x.prices/index.html');
  assert.ok(prices.includes('data-licence="nc"') && prices.includes('indicative'));
  const script = read('extension/ro.x.walls/index.html');
  assert.ok(script.includes('data-licence="terms"') && script.includes('Change the open project'));
});

test('author pages, publishing, the legal drafts, the assets', () => {
  assert.ok(read('authors/index.html').includes('Ana Pop'));
  assert.ok(read('authors/ana/index.html').includes('https://forum.lapinbim.com/u/ana'));
  assert.ok(read('publish/index.html').includes('/dashboard/'));
  for (const f of ['terms-of-use', 'author-terms', 'privacy', 'notice-and-action']) assert.ok(existsSync(join(out, 'legal', `${f}.html`)), f);
  assert.ok(read('legal/privacy.html').includes('RO51725860'));
  for (const f of ['store.css', 'store.js', 'theme.js', 'icon.svg']) assert.ok(existsSync(join(out, 'assets', f)), f);
  assert.ok(existsSync(join(out, '404.html')));
});

test('the helpers', () => {
  assert.equal(authorSlug({ name: 'Ștefan Ăla' }), 'stefan-ala');
  assert.equal(authorSlug({ name: 'X', github: 'Octo-Cat' }), 'octo-cat');
  assert.equal(licenceMark('MIT OR CC-BY-NC-4.0'), 'permissive');
  assert.equal(licenceMark('CC-BY-NC-SA-4.0'), 'nc');
  assert.equal(licenceMark('LicenseRef-Firm'), 'terms');
  assert.equal(markdown('# T\n\nA **b** [c](https://x.ro) <i>\n\n- one\n- two'), '<h2>T</h2>\n<p>A <strong>b</strong> <a href="https://x.ro">c</a> &lt;i&gt;</p>\n<ul><li>one</li><li>two</li></ul>');
  assert.equal(markdown('[x](javascript:alert(1))'), '<p>[x](javascript:alert(1))</p>');
});

test('a paid extension: Paid and its price on its card; Buy at the seller\'s, sold by its author through its provider, their terms, no download', () => {
  assert.match(read('index.html'), /data-extension="ro.x.paid"[\s\S]*?data-paid[^>]*>Paid · 29 EUR/);
  assert.ok(!/data-extension="ro.x.living"[^]*?<\/a>/.exec(read('index.html'))[0].includes('data-paid'), 'a free one is not marked');
  const html = read('extension/ro.x.paid/index.html');
  assert.ok(html.includes('href="https://ana.gumroad.com/l/x"') && html.includes('data-buy-link'));
  assert.ok(html.includes('Sold by Ana Pop through Gumroad.'));
  assert.ok(html.includes('href="https://ana.example/terms"'));
  assert.ok(html.includes('29 EUR, indicative'));
  assert.ok(!html.includes('data-download') && !html.includes('data-downloads='), 'no download, no public count');
  assert.ok(!html.includes('api/licensed'), 'the licensed address is Lapin\'s, not a link');
});

test('an extension module: the full-access warning, desktop only, what it needs, its source, its licence text, the EULA before its download', () => {
  const dir = join(out, 'modules');
  const mod = base({
    id: 'ro.ciuntucbimstudio.planning-plus', name: 'Planning+', summary: 'More planning', kind: 'module', license: 'LicenseRef-PlanningPlus',
    permissions: ['model.write', 'full'], requires: ['planning', 'cost'], engine: { assembly: 'Lapin.PlanningPlus.dll' }, contract: '1.x', ui: { css: true }, sdk: '1.x',
    eula: { file: 'EULA.txt', version: '2026-11' }, contents: { file: 'p.lapinext' },
    package: { url: 'https://lapinbim.com/extensions/files/p/0.1.0/p.lapinext', sha256: 'd'.repeat(64), size: 150000, download: 'https://store.lapinbim.com/api/download/p/0.1.0',
      source: { repo: 'https://github.com/Ciuntuc-BIM-Studio/lapin-planning-plus', commit: 'e'.repeat(40), tag: 'v0.1.0', lapinPro: 'f'.repeat(40), dotnet: '10.0.300', node: '22' },
      module: { requires: { cost: '^1', planning: '^1' }, files: 26, unpacked: 600000, desktopOnly: true } },
  });
  const plain = base({ id: 'ro.ciuntucbimstudio.ui-only', name: 'UI only', summary: 'A plug-in', kind: 'module', license: 'MIT', permissions: ['full'], ui: {}, sdk: '1.x', contents: { file: 'u.lapinext' },
    package: { url: 'https://lapinbim.com/extensions/files/u/1.2.0/u.lapinext', sha256: 'e'.repeat(64), size: 900 } });
  buildSite({ index: { format: 'lapin-extensions-index', version: 1, extensions: [...index.extensions, mod, plain] }, out: dir, history: false, store: 'https://store.lapinbim.com/api/',
    texts: { [mod.id]: { license: 'Licence <terms>', eula: 'You accept <this>.' } } });
  const list = readFileSync(join(dir, 'index.html'), 'utf8');
  assert.ok(list.includes('data-filter-kind="module"'));
  assert.match(list, /data-extension="ro.ciuntucbimstudio.planning-plus"[\s\S]*?data-full[^>]*>Full access · desktop only/);
  const html = readFileSync(join(dir, 'extension', mod.id, 'index.html'), 'utf8');
  assert.ok(html.includes('data-module-warning') && html.includes('with full access'));
  assert.match(html, /<li data-perm-full><strong>Run code with everything you can do on this computer[^<]*<\/strong><\/li><li>Change the open project/, 'full access first, in strong words');
  assert.ok(html.includes('data-desktop-only') && html.includes('Desktop app only.'));
  assert.ok(html.includes('<code>planning</code> <span class="muted">api ^1</span>'));
  assert.ok(html.includes(`href="https://github.com/Ciuntuc-BIM-Studio/lapin-planning-plus/tree/${'e'.repeat(40)}"`) && html.includes('(v0.1.0)'));
  assert.ok(html.includes('Licence &lt;terms&gt;') && html.includes('You accept &lt;this&gt;.'), 'the texts escaped');
  assert.ok(html.includes('I have read and accept this licence agreement (version 2026-11)'));
  assert.match(html, /<a class="btn small" href="https:\/\/store.lapinbim.com\/api\/download\/p\/0.1.0" rel="nofollow" data-download data-eula-download hidden>/, 'the download waits for the EULA');
  assert.ok(html.includes('Lapin’s desktop app: File → Extensions…'));
  assert.ok(!html.includes('A script can do on your computer'), 'not the script notice');
  const ui = readFileSync(join(dir, 'extension', plain.id, 'index.html'), 'utf8');
  assert.ok(ui.includes('data-module-warning') && !ui.includes('data-eula'), 'no EULA: the plain download');
  assert.match(ui, /data-download>Download the file/);
  assert.ok(ui.includes('interface plug-in') && !ui.includes('engine code'));
});
