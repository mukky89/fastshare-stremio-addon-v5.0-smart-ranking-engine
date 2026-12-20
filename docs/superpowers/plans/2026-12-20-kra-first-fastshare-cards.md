# Stream Cinema first, FastShare cards, no Webshare — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Webshare off, split the addon into a rows addon and a "⚡ FastShare zdroje" sources addon, and give FastShare cards Stream Cinema's layout (7.24.0).

**Architecture:** Two env-driven flags in a new `src/feature-flags.js`. Webshare is cut at its single entry point, `unifiedConfig()`. The split is a `part` field in the config token, read by the final manifest builder (`manifest-compat.js`), the final stream handler (`stream-presenter.js`) and the settings page (`configure-fix.js`). TV streams stay in the rows addon because `tv-channels.js` answers them before the presenter.

**Tech Stack:** Node.js, Express, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-20-kra-first-fastshare-cards-design.md`

## Global Constraints
- Webshare is off unless env `WEBSHARE=on`; split is on only with env `SPLIT_SOURCES=on`.
- Sources addon: id `community.fastshare.sources`, name `⚡ FastShare zdroje`, stream types `movie`, `series`, idPrefixes `tt`, `concert`, `person-credit:`.
- Rows addon (token without `part`, split on): stream resource only for type `tv`, idPrefix `fstv:`; other stream requests answer `{ "streams": [] }`.
- Card name `⚡ FastShare`, the first one `⚡ FastShare ⭐`; lines 📖 📅⏱ 📺 💾 🔊 📄, empty lines dropped.
- No password retyping: the sources install link is built from the saved token.
- `VERSION` = `7.24.0` in `src/config.js` and `package.json`.

## Review Focus
- An old token that still holds Webshare credentials → no Webshare login anywhere (test in Task 1).
- Split on, a TV channel opened from the rows addon → still plays (test in Task 2).
- Split on, a concert from the "Koncerty" row → served by the sources addon, not dropped (manifest idPrefixes test in Task 2).
- Gear button on the sources addon, then saving → new token keeps `part: "sources"` (test in Task 2).
- Series episode or a title without Czech name → 📖 falls back to the original title with `S01E05` (test in Task 3).

---

### Task 1: Webshare off

**Files:** Create `src/feature-flags.js`; modify `src/unified-server.js` (`unifiedConfig`), `src/manifest-compat.js` (name, description, config keys), `src/configure-fix.js` (hide Webshare fields, labels); test `test/webshare-off.test.js`.

**Interfaces — Produces:** `webshareEnabled(): boolean`, `splitSources(): boolean` (read `process.env` on every call).

- [ ] Test: with `WEBSHARE` unset, `unifiedConfig({ params: { config: <token with webshareUsername/Password> } }).webshare` is `{ username: '', password: '' }`, and also when only `WEBSHARE_USERNAME` env is set; with `WEBSHARE=on` the credentials come back. Manifest name is `FastShare` and has no `webshareUsername` config key when off. Settings page HTML has no `webshareUsername` input when off.
- [ ] Run `node --test test/webshare-off.test.js` → FAIL.
- [ ] Implement; `credentialsFromForm` ignores Webshare fields when off.
- [ ] Run `npm test` → all pass. Commit.

### Task 2: Split into rows and sources

**Files:** Modify `src/feature-flags.js` (+ `addonPart(cfg): 'all'|'rows'|'sources'`), `src/manifest-compat.js`, `src/stream-presenter.js` (`send` early return), `src/configure-fix.js` (install box, keep `part` on POST); test `test/addon-parts.test.js`.

- [ ] Tests: `addonPart({part:'sources'})` → `sources`; `addonPart({})` → `rows` with split on, `all` with it off. Manifest for a sources token matches the Global Constraints and has `catalogs: []`. Manifest for a plain token with split on has stream resource `{ name:'stream', types:['tv'], idPrefixes:['fstv:'] }` and keeps catalogs. Over HTTP with split on: plain token `GET /<t>/stream/movie/tt0111161.json` → `{ streams: [] }`; plain token `GET /<t>/configure` contains a `stremio://` link whose token decodes with `part: 'sources'`; `POST /configure` with `existing=<sources token>` keeps `part: 'sources'` (FastShare login stubbed).
- [ ] Run → FAIL. Implement. Run `npm test` → pass. Commit.

### Task 3: Cards like Stream Cinema

**Files:** Modify `src/stream-presenter.js` (`presentStreams(streams, prefs, info = {})`, `compactCard`, `send` loads `info` from `runtime.getMeta` + `preferredLocalizedTitle`), update `test/stream-presenter.test.js`.

**Interfaces — Consumes:** `runtime.getMeta(type, id)` → `{ title, year, season, episode, localizedTitleData }`; `preferredLocalizedTitle(meta, fallback)` from `src/catalogs.js`.

- [ ] Tests (replace the old compact-card asserts): film card with `info {title:'Hobit: Šmakova dračí poušť', year:'2013'}` →
  name `⚡ FastShare ⭐`, lines `📖 Hobit: Šmakova dračí poušť`, `📅 2013 ⏱ 42:09`, `📺 4K DV HEVC WEB-DL`, `💾 7.3 GB`, `🔊 CZ · Atmos 5.1`, `📄 <file>`; second card has no ⭐; `info.episode 'S01E08'` → `📖 <title> · S01E08`; no info → no 📖/📅 line but `⏱ 42:09` stays; `EN Audio • CZ titulky` → `🔊 EN, CZ titulky`; `Audio neoverené` → `🔊 ❔ neoverené`. Filters, dedupe and nuvio tests unchanged.
- [ ] Run → FAIL. Implement. Run `npm test` → pass. Commit.

### Task 4: Release

- [ ] Bump `VERSION` to `7.24.0`; `npm test` → pass; commit and push to `main`.
- [ ] `railway variables --set SPLIT_SOURCES=on` (Railway redeploys); wait for `/health` to show `7.24.0`.
- [ ] Live check with the user's token: rows manifest name `FastShare` and stream resource `tv` only; rows film streams empty; TV stream still resolves; sources manifest correct; sources Hobit (`tt1170358`) streams have the new cards and no `wsfiles` URLs; configure page shows the install button.
