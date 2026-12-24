// Films the REAL desktop app: real bridge, real PTY, real UI in Chromium. Nothing on screen is mocked.
//   node film/film.mjs --app <checkout with apps/desktop/dist built> --scene <scene.mjs> --work <dir> --out <dir>
// Writes numbered PNG frames plus frames.json ({file, t} with t in ms) and marks.json.
import { createRequire } from 'node:module';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values: arg } = parseArgs({ options: {
  app: { type: 'string' }, scene: { type: 'string' }, work: { type: 'string' }, out: { type: 'string' },
} });
for (const name of ['app', 'scene', 'work', 'out']) if (!arg[name]) throw Error(`--${name} is required`);
const root = resolve(arg.app), work = resolve(arg.work), out = resolve(arg.out);
const load = path => import(pathToFileURL(join(root, path)));
const { chromium } = createRequire(join(root, 'apps/desktop/package.json'))('@playwright/test');
const { createRealBackend } = await load('test/helpers/desktop.mjs');
const { IpcServer, generateToken } = await load('apps/desktop/server/ipc.js');
const { SettingsStore } = await load('apps/desktop/bridge/settings.js');
const scene = await import(pathToFileURL(resolve(arg.scene)));

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await mkdir(work, { recursive: true });
await scene.prepare(work);

const settings = new SettingsStore({ path: join(out, 'settings.json') });
await settings.load();
await settings.updateAndSave({
  onboarding: { completed: true },
  layout: { restoreTabs: false },
  appearance: { themeSource: 'dark', fontSize: 24, fontFamily: 'Ubuntu Sans Mono, Noto Sans Mono CJK SC, Noto Color Emoji, monospace' },
});
const backend = await createRealBackend();
// The UI rightly refuses to name a command, so the demo shell (clean prompt, neutral folder) is
// substituted here, on the server side. Everything after the spawn is the unmodified product.
const create = backend.bridge.create.bind(backend.bridge);
backend.bridge.create = options => create({
  ...options, command: '/bin/bash', args: ['--noprofile', '--rcfile', join(work, '.rc'), '-i'], cwd: work, label: 'pizza-rocket',
});
const token = generateToken();
const server = new IpcServer({ bridge: backend.bridge, settings, token, staticRoot: join(root, 'apps/desktop/dist') });
const { url } = await server.listen();
const browser = await chromium.launch({ channel: 'chrome' });
const frames = [], marks = [], writes = [];
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, colorScheme: 'dark' });
  const page = await context.newPage();
  // Redaction: the work folder's real location never reaches a frame.
  await page.addInitScript(prefix => {
    const scrub = node => {
      const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) if (walk.currentNode.data.includes(prefix)) walk.currentNode.data = walk.currentNode.data.replaceAll(prefix, '~/pizza-rocket');
    };
    new MutationObserver(() => document.body && scrub(document.body)).observe(document, { childList: true, subtree: true, characterData: true });
  }, work);
  await page.goto(`${url}/#token=${token}`);
  page.on('pageerror', error => console.error('page error:', error.message));
  await page.locator('.pane').first().waitFor({ timeout: 15000 }).catch(async error => {
    await page.screenshot({ path: join(out, 'failed.png') });
    throw error;
  });
  await page.waitForTimeout(1500);
  const cdp = await context.newCDPSession(page);
  let start = null;
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    start ??= metadata.timestamp;
    const file = `${String(frames.length).padStart(5, '0')}.png`;
    frames.push({ file, t: Math.round((metadata.timestamp - start) * 1000) });
    writes.push(writeFile(join(out, file), Buffer.from(data, 'base64')));
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 });
  const wait = ms => page.waitForTimeout(ms);
  await scene.play({
    page, wait,
    mark: name => marks.push({ name, t: Math.round(Date.now() - start * 1000) }),
    type: async (text, { enter = true } = {}) => {
      await page.keyboard.type(text, { delay: 65 });
      if (enter) { await wait(250); await page.keyboard.press('Enter'); }
    },
  });
  await cdp.send('Page.stopScreencast');
  const end = Math.round(Date.now() - start * 1000);
  await Promise.all(writes);
  await writeFile(join(out, 'frames.json'), JSON.stringify(frames));
  await writeFile(join(out, 'marks.json'), JSON.stringify({ marks, end }, null, 1));
  console.log(`${frames.length} frames, ${frames.at(-1)?.t} ms`, marks);
} finally {
  await browser.close();
  await server.close();
  await backend.shutdown();
}
process.exit(0);
