# Day 3 facts (2026-12-24)

What the episode claims, and where each claim comes from. All results are builder-verified.
"Evidence" files are in `artifacts/devlog/003/evidence/`.

- **Before footage:** `33fb93a` (`main` after episodes 1 and 2). **After footage:** `5ffb10e`. Two scenes:
  `scene.mjs` (commands) and `settings.mjs` (choosing the preset). Real app, real bash, on the Linux demo
  machine. `bake` and `launch` are props; `launch` really exits 9.
- **Nothing was drawn before:** the option "Living — reactive mascot" and the comment "nothing animates" are both
  in `33fb93a`. This was planned work that said so in the code, not a bug.
- **The second checkbox:** the preset did not turn on the "Mascot" box, so choosing it showed nothing even
  with the mascot built. Found while writing the browser test. The main animation switch still wins.
- **428 passing:** `npm run verify`, Linux x64: 428 passed, 0 failed, 38 skipped (`verify.txt`).
- **24 browser tests:** run separately (`e2e.txt`). Seven mascot tests (`unit-mascot.txt`), part of the 428.
- **Undone on purpose:** five pieces were broken one at a time, and a test failed each time: the result missing in
  the runtime, missing in the bridge, the settings ignored, the exit code not judged, and reacting to old commands.
- **Code on screen:** wrapped and shortened, with "…" where something is missing. Test output is shortened too.
- **Edited:** clips are cropped, and playback is slowed and paused. On four slides, two parts of one
  clip are stacked.

## Not claimed

- The mascot is off by default. It reacts to commands only with the shell line from episode 2.
- No agent or approval moods, no particles and no creature packs yet.
- #7 proposed Rive for the drawing. This one is SVG and CSS, with no new dependency.

## Left out, usable in a recut

- After a minute with nothing to do it falls asleep; when the shell closes it does too (end of `after.mp4`).
- If the connection drops it goes grey.
- If the system asks for reduced motion, it does not appear.
- zsh was tried for real today and works.
