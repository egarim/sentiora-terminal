# Devlog videos

Marketing only; nothing here ships with the product. The plan is in `docs/devlog/PLAN.md`.

## The camera space

Every slide keeps the same empty 16:9 box, so the camera goes in one position for the whole video:

| Video | Left | Top | Width | Height |
| --- | --- | --- | --- | --- |
| `epNNN.mp4` (1920x1080) | 1216 | 689 | 624 | 351 |
| `epNNN-vertical.mp4` (1080x1920) | 308 | 110 | 720 | 405 |

The box is `CAMERA` in `src/kit.tsx`.

## Where the material is

| What | Where | In git |
| --- | --- | --- |
| Talking script with times | `episodes/<n>/script.md` | yes |
| Facts, sources and leftovers for a recut | `episodes/<n>/day.md` | yes |
| The filmed scene, repeatable | `episodes/<n>/scene.mjs` | yes |
| Slides | `src/Episode<n>.tsx` | yes |
| Finished videos and clips | `artifacts/devlog/<n>/*.mp4` | no |
| Every filmed frame, with timing | `artifacts/devlog/<n>/raw/` | no |
| Command output quoted on slides (from episode 2) | `artifacts/devlog/<n>/evidence/` | no |

What is not in git exists only on the computer that made it, so back up `artifacts/devlog/`. The clips
and videos can be made again from the commits named in `day.md`; the saved command output cannot.

## Making or remaking a video

From this folder:

```bash
npm ci
npm --prefix ../../apps/desktop run build
node film/film.mjs --app ../.. --scene episodes/001/scene.mjs --work <empty dir> --out ../../artifacts/devlog/001/raw/after
node film/encode.mjs ../../artifacts/devlog/001/raw/after ../../artifacts/devlog/001/after.mp4
npx remotion render src/index.ts ep001 ../../artifacts/devlog/001/ep001.mp4 --public-dir=../../artifacts/devlog/001
```

`before.mp4` is filmed the same way with `--app` pointing at a checkout of the older commit.
`ep001-vertical` is the 1080x1920 cut. `npm run studio -- --public-dir=...` opens the editor.
Filming needs Google Chrome installed.

Remotion is free for individuals and companies of up to 3 people; larger companies need a license.
