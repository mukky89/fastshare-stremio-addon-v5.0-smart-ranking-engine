# Stream Cinema first, FastShare cards like Stream Cinema, no Webshare (7.24.0)

## Intent
The user watches through Stremio (PC and TV) and now also uses the Stream Cinema CZ/SK
addon (kra.sk). They want its sources listed before FastShare, FastShare cards that read
like Stream Cinema's, and Webshare gone (the Webshare account has no VIP: free links run
at ~300 kB/s and refuse byte ranges, so Stremio cannot play them).

## Goals
- Webshare no longer appears anywhere: sources, board rows, availability checks, settings page.
- Under a film, Stream Cinema's group comes before FastShare's.
- The home board keeps our rows, with 📺 TV first, above Stream Cinema's rows (earlier request).
- FastShare cards use Stream Cinema's line layout.

## Non-goals / anti-goals
- No kra.sk or Stream Cinema code in this addon (declined: private, protected API).
- Must not break TV channel playback, concert rows, filters (lang/maxQuality/maxSizeGB) or Nuvio card style.
- The user must not have to retype passwords.

## Constraint
Stremio orders stream groups and board rows by addon install order; an addon cannot change it.
Stream Cinema was installed last, so it is last in both.

## Approaches
1. **Split into two addons (picked by the user).** The installed addon keeps rows, meta and TV
   streams and stops answering film/series streams. A second small addon, "⚡ FastShare zdroje",
   installed now, lands after Stream Cinema and answers film/series streams.
   Trade-off: one extra install for the user.
2. Reinstall the one addon. Stream Cinema's sources come first, but all our rows (TV too) drop
   below Stream Cinema's rows. Rejected by the user.
3. Reorder with a third-party addon manager that needs the Stremio password. Not considered
   further: one addon cannot be split between two positions anyway.

## Design
- **Webshare off:** `unifiedConfig()` (the one place every module reads credentials from)
  returns empty Webshare credentials unless env `WEBSHARE=on`. Manifest name "FastShare",
  description without Webshare; the settings page hides the Webshare fields.
- **Split:** config token gains `part`. With env `SPLIT_SOURCES=on`:
  - no `part` (the existing install): catalogs, meta, and streams only for TV ids (`fstv:`);
    every other stream request answers `{ streams: [] }`. Manifest stream resource limited to `tv`.
  - `part: "sources"`: own manifest id `community.fastshare.sources`, name "⚡ FastShare zdroje",
    only the `stream` resource for movie/series (`tt`, `concert`, `person-credit:` ids), no catalogs.
  - The settings page (gear button) gets a "Nainštalovať ⚡ FastShare zdroje" button that builds
    the same token plus `part: "sources"`; saving from the sources addon's own gear keeps `part`.
- **Cards** (compact style), name `⚡ FastShare` (top one `⚡ FastShare ⭐`):
  ```
  📖 <Czech/Slovak title from preferredLocalizedTitle> [SxxEyy for episodes]
  📅 <year> ⏱ <duration>
  📺 <quality> <HDR/DV/10bit/3D> <codec>
  💾 <size>
  🔊 <languages: CZ, SK, EN, CZ tit…> · <audio format: Atmos, TrueHD, 5.1…>
  📄 <file name>
  ```
  Lines with nothing to show are dropped. The 📄 line stays (our call): FastShare matches by
  file name, so it is how the user spots a wrong file. FPS and full audio track lists are not
  available from FastShare.

## Left to the builder
Exact badge-to-line mapping, tests, version bump to 7.24.0, Railway env vars, deploy.
