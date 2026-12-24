# Day 2 facts (2026-12-24)

What the episode claims, and where each claim comes from. All results are builder-verified.
"Evidence" files are in `artifacts/devlog/002/evidence/`.

- **Before footage:** `df92f12`. **After footage:** `767c266`. Same scene, real app, real bash with the shipped
  `shell-integration/bash` snippet. The commands `bake`, `launch` and `land` are props; `launch` really exits 9.
- **Nobody fed the view:** `git grep 'session={'` in `apps/desktop/ui` on `df92f12` finds nothing
  (`who-passes-session.txt`). The parser had no caller outside its tests (`who-calls-parser.txt`).
- **It would have hidden the terminal:** `hidden={session.blocks.length > 0}` in `TerminalView.tsx` on `df92f12`.
- **The marks:** printed by a real bash (`marks.txt`, from `marks-script.mjs`). The slide shows the ones for `false`.
- **The forgotten test:** `test/telekinesis-contract.test.js`, added on 2026-12-06, was in no suite. The full run
  was green (412 passed) while this file, run by hand, failed 1 of 7 (`contract-test-first-run.txt`): the new
  method `terminal.blocks` was missing from the contract document. That was our own omission, made the same day.
  `test/shutdown-reaps.test.js` was forgotten too; it only runs on Windows and **has not been run there** since.
- **420 passing:** `npm run verify`, Linux x64: 420 passed, 0 failed, 38 skipped (`verify.txt`).
- **22 browser tests:** run separately (`e2e.txt`).
- **Undone on purpose:** seven pieces were removed one at a time, and a test failed each time: the permission on
  `terminal.blocks`, the version in the runtime, the bridge asking for it, ignoring full-screen programs, the
  size limit, a test file dropped from the suite, and the list following the version. The last one first failed
  only to compile, so it was redone.
- **Not claimed:** zsh and PowerShell have not been tried in the app. The user has to add one line to their shell
  profile; the app shows it and does not edit the file.
- **Code on screen:** long lines are wrapped and unrelated ones left out ("…"). Some test output is left out.
- **Edited:** clips are cropped, and playback is slowed and paused in places.

## Left out, usable in a recut

- An empty line or Ctrl+C at the prompt does not count as a command.
- A progress bar is stored as its last state, "oven at 100%", not every step.
- The last 100 commands are kept, up to 500 lines each; a cut one says so.
- Any program can print fake marks, so an exit code in the list is a claim, not proof.
