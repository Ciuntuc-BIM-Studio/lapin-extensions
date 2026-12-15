# TreeGen plants (`ro.ciuntucbimstudio.treegen`): a DRAFT

Realistic trees, shrubs and garden crops in Lapin's realistic view, grown in the background by TreeGen Studio, through Lapin's open
hook for plant providers (SDK 1.5). It also adds TreeGen's catalogue to the planting library (a planting's *More species…*).
Source: https://github.com/Ciuntuc-BIM-Studio/lapin-treegen (MIT).

## Credit

The trees are grown by **TreeGen Studio** (`threejs-tree-gen`), by **SamG-Coder and contributors**:
https://github.com/SamG-Coder/ProcThreeTree, version 2.13.0, commit `33bc436d0e555c9f73a86585f663b07fb98b8978`, MIT licence,
© 2026 SamG-Coder and contributors. All the tree generation, species data and textures are theirs; this extension only carries
their `src/` unchanged and connects it to Lapin. **It is not made or endorsed by TreeGen's author.** TreeGen's CC BY country-range
data is not included.

## Why it is a draft

`manifest.json` is the extension's own `manifest.json` (the lapin-treegen repository) with `package` added, as the catalogue
requires. These values are placeholders until the steps below are done, so `build-index.mjs` and `publish.mjs` leave it out:

| Field | Now | To fill in |
|---|---|---|
| `lapin` | `PLACEHOLDER` | the first Lapin release that contains plant providers S2–S6 (not released yet): `>=0.1.<build>`. Also in the lapin-treegen `manifest.json`, which must equal this one but for `package`. |
| `package.source.commit` | `PLACEHOLDER` | the full lapin-treegen commit the package is built from (pushed; its tag `v0.1.0` must point at it). |
| `package.source.lapinPro` | `PLACEHOLDER` | the full lapin-pro commit of that release. |
| `package.sha256`, `package.size` | those of a local, unsigned pack | the package built by `node tools/build-module.mjs --only ro.ciuntucbimstudio.treegen` (or the CI artifact), identical in both builds. |

`package.url` is where `tools/publish.mjs --upload` puts the file. Screenshots: `screenshot*.webp` (the garden, a close tree,
TreeGen's catalogue in the planting library, the settings dialog).
