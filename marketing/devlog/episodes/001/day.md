# Day 1 facts (2026-12-24)

What the episode claims, and where each claim comes from. All results are builder-verified.

- **Before footage:** `main` at `f1e23e5`. **After footage:** the same scene on the fix. Both are the
  real app with a real shell. The demo folder and `preflight` output are props made for the video.
- **397 passing:** `npm run verify` on `f1e23e5`, Linux x64: 397 passed, 0 failed, 37 skipped.
- **401 passing:** the same command with the fix: 401 passed, 0 failed, 37 skipped.
- **Three new browser tests:** `E2E-18` to `E2E-20`, run separately from the 401.
- **Never called:** `styledFrame()` in `src/session.js` had no caller. The UI also never passed styled
  rows to the painter, so both connections were missing.
- **Stand-in:** the bridge test's stand-in runtime supplied the styled rows itself.
- **Two features plugged in:** colors (T-SEN-11) and path links (T-SEN-12).
- **Command blocks not plugged in:** nothing calls `parseOsc133` outside its tests, and no parent
  passes `session` to `TerminalView` (T-SEN-13). Unlike the other two, its documentation already said
  so: `docs/desktop/living-terminal.md`, "Not wired yet".
- **Code on screen:** from `f1e23e5` (before) and `8a568aa` (after). Long lines are wrapped and unrelated
  ones left out. Test output leaves out timings and the 17 older browser tests.
- **Edited:** the clips are cropped, playback is slowed and paused in places, and the demo folder's real path is
  replaced on screen with `~/pizza-rocket`.
