# Devlog videos

Marketing only; nothing here ships with the product. The plan is in `docs/devlog/PLAN.md`.

Videos and footage go to `artifacts/devlog/<episode>/`, which git ignores. From this folder:

```bash
npm ci
npm --prefix ../../apps/desktop run build
node film/film.mjs --app ../.. --scene episodes/001/scene.mjs --work <empty dir> --out <film dir>
node film/encode.mjs <film dir> ../../artifacts/devlog/001/after.mp4
npx remotion render src/index.ts ep001 ../../artifacts/devlog/001/ep001.mp4 --public-dir=../../artifacts/devlog/001
```

`before.mp4` is filmed the same way with `--app` pointing at a checkout of the older commit.
`ep001-vertical` is the 1080x1920 cut. `npm run studio -- --public-dir=...` opens the editor.
Filming needs Google Chrome installed.

Remotion is free for individuals and companies of up to 3 people; larger companies need a license.
