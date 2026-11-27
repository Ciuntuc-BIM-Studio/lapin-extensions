# Planning+ (`ro.ciuntucbimstudio.planning-plus`): a DRAFT

This entry is a **draft**. Its manifest holds `PLACEHOLDER` values, so `tools/build-index.mjs` and `tools/publish.mjs` leave it out of the
index, and Lapin never sees it, until every one is filled in. `node tools/validate.mjs --only ro.ciuntucbimstudio.planning-plus`
checks it as a manifest (and its package when it is in `dist/modules/`, rebuilt by `tools/build-module.mjs`).

`manifest.json` is planning-plus's own `manifest.json` (the lapin-planning-plus repository, at the commit in `package.source.commit`)
with `package` added: the package's own `manifest.json` must be the same but for `package`, as Lapin checks at install and at every start.
A change to any field but `package` is therefore made in the lapin-planning-plus repository first, packed again, and copied here.

## What the user decides before it can be published

| Field | Now | To decide |
|---|---|---|
| `name` | `Planning+` | the name (lapin-pro `docs/plan-extension-modules.md` §9, question 2); it is not marked PLACEHOLDER only because the package's manifest must be this one |
| `license` | `LicenseRef-PLACEHOLDER` | the licence (§5): its id, and `LICENSE.txt` in the package |
| `eula.version`, `EULA.txt` | `PLACEHOLDER-1` | whether a EULA is wanted, its text and version |
| `description` | `PLACEHOLDER: …` | the store page's text, the credits (Yoram Mass PhD: his credit line waits on his answer) |
| `package.source.repo` | `https://github.com/Ciuntuc-BIM-Studio/lapin-planning-plus` | the repository does not exist on GitHub yet (§9, question 7: private or public). Private: the catalogue's CI needs the secret `MODULE_SOURCE_TOKEN`, a read-only token for it |
| `package.source.commit` | `edd0e91…` (lapin-planning-plus, local only) | pushed, and tagged `v0.1.0` (then add `"tag": "v0.1.0"`) |
| `package.source.lapinPro` | `3e6db3ea5…` (lapin-pro `feat/ext-s5-host`, local only) | merged and pushed: the CI fetches that commit from GitHub |
| `package.url` | its future copy on lapinbim.com | publish.mjs takes the package rebuilt from its source (`dist/modules/…`); the address is where publish copies it |

Once they are filled in (in lapin-planning-plus: `manifest.json`, `LICENSE.txt`, `EULA.txt`; then `node scripts/pack.mjs`, and the new
`package.sha256` and `size` here), the pull request's **Module build** check rebuilds the package from its source and must find the same
bytes. `publish.mjs` refuses a package whose `LICENSE.txt` or EULA still says `PLACEHOLDER`.

Built and compared on 27.11.2026 against lapin-pro `3e6db3ea5` (`.NET SDK 10.0.300`, Node 22.22.3, macOS): two builds from fresh
checkouts in different folders gave the same 147857 bytes, sha256 `93fc0d4e…`.
