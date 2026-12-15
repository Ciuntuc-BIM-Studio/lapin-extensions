# MC-LBS (`ro.ciuntucbimstudio.planning-plus`)

MC-LBS, the Mass Consultants Location Based Schedule, an extension module for Lapin's desktop app, over its open `planning` and `cost`
modules: Construction → Location-based schedule (a time–location chart, on sheets too), Tasks from product × location…, Procurement chains
in Generate schedule…, and Cash flow (certificates, retention, advance, payment terms, the peak funding need, XLSX and CSV).

- Source: https://github.com/Ciuntuc-BIM-Studio/lapin-planning-plus (MIT, Copyright (c) 2026 Yoram Mass, Mass Consultants).
- Schedules and cash-flow figures are indicative.
- It runs code with full access to the computer (`"permissions": ["full"]`) and installs in the desktop app only.

`manifest.json` is the extension's own `manifest.json` (in the source repository, at the commit in `package.source.commit`) with `package`
added: the package's own `manifest.json` must be the same but for `package`, as Lapin checks at install and at every start. A change to
any other field is made in the source repository first, packed again, and copied here.

The package is the one `tools/build-module.mjs` rebuilds from that commit and lapin-pro's `package.source.lapinPro`; `package.sha256` and
`size` are those of the build in CI's environment (Linux x64, Ubuntu 22.04, .NET SDK 10.0.300, Node 22).
