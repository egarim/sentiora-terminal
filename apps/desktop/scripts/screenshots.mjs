// Generates the screenshots used by README.md and the tutorials.
//
// Run from the repository root:  npm --prefix apps/desktop run screenshots
//
// Why a script rather than hand-taken images: a screenshot that cannot be regenerated is a claim
// nobody can re-verify. This boots the real bridge, drives the real built UI in Chromium, and writes
// PNGs to docs/images. It is not part of `npm test` -- it is a documentation tool, and a failure here
// should not redden CI.
//
// Each scenario runs in its own process: several real-PTY lifecycles in one process can hit the
// native teardown crash recorded on #21, and a crashed capture must not take the others with it.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeBackend, createRealBackend, temporaryDirectory, removeDirectory } from '../../../test/helpers/desktop.mjs';
import { IpcServer, generateToken } from '../server/ipc.js';
import { SettingsStore } from '../bridge/settings.js';

const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const OUT = fileURLToPath(new URL('../../../docs/images', import.meta.url));
const FIXTURE = fileURLToPath(new URL('../../../test/fixtures/interactive.mjs', import.meta.url));
const ONBOARDED = { onboarding: { completed: true } };

async function startApp({ real = false, settingsPatch = null } = {}) {
  const backend = real ? await createRealBackend() : await createFakeBackend({});
  const dir = await temporaryDirectory('sentiora-shots-');
  const settings = new SettingsStore({ path: join(dir, 'settings.json') });
  await settings.load();
  if (settingsPatch) await settings.updateAndSave(settingsPatch);
  const token = generateToken();
  const server = new IpcServer({ bridge: backend.bridge, settings, token, staticRoot: DIST });
  const { url } = await server.listen();
  return {
    url,
    token,
    backend,
    launchUrl: `${url}/#token=${token}`,
    auth: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    async stop() {
      await server.close();
      await backend.shutdown();
      await removeDirectory(dir);
    },
  };
}

/** Opens the app, launches a shell if the first-run screen is showing, and waits for the pane. */
async function launchShell(page, app) {
  await page.goto(app.launchUrl);
  const launch = page.getByRole('button', { name: 'Launch terminal' });
  if (await launch.isVisible().catch(() => false)) await launch.click();
  await page.locator('.pane').first().waitFor({ timeout: 30000 });
}

async function capture(name, fn) {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await fn(page);
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(OUT, name + '.png') });
    console.log('wrote docs/images/' + name + '.png');
    await context.close();
  } finally {
    await browser.close();
  }
}

const CAPTURES = {
  // First run: the shell picker, before anything is launched.
  async onboarding() {
    const app = await startApp();
    try {
      await capture('onboarding', async page => {
        await page.goto(app.launchUrl);
        await page.getByRole('dialog').waitFor();
      });
    } finally {
      await app.stop();
    }
  },

  // A real terminal, launched by the app itself. No keyboard input: the boot tab's prompt is enough
  // to show what the product is, and typing here has been the one thing that reliably crashed the
  // capture process (the #21 teardown defect).
  async workspace() {
    const app = await startApp({ real: true, settingsPatch: ONBOARDED });
    try {
      await capture('workspace', async page => {
        await page.goto(app.launchUrl);
        await page.locator('.pane').first().waitFor({ timeout: 30000 });
        await page.waitForTimeout(1200);
      });
    } finally {
      await app.stop();
    }
  },
  // The viewer: a subagent tree with both directions of an exchange.
  async viewer() {
    const app = await startApp({ real: true, settingsPatch: ONBOARDED });
    try {
      await capture('viewer', async page => {
        const parent = await app.backend.bridge.create({ command: process.execPath, args: [FIXTURE], cols: 100, rows: 28, label: 'orchestrator' });
        const child = await app.backend.bridge.create({ command: process.execPath, args: [FIXTURE], cols: 100, rows: 28, parentSessionId: parent.sessionId, label: 'researcher' });
        await page.goto(app.launchUrl);
        await page.locator('.pane').first().waitFor({ timeout: 30000 }).catch(() => {});
        const post = (to, payload, from) => page.request.post(app.url + '/api/sessions/' + to + '/messages', {
          headers: app.auth, data: { payload, ...(from ? { from } : {}) },
        });
        await post(child.sessionId, { task: 'summarise the release notes' }, parent.sessionId);
        await post(parent.sessionId, { result: 'three defects, one decision' }, child.sessionId);
        await page.waitForTimeout(2500);
      });
    } finally {
      await app.stop();
    }
  },

  // Split panes.
  async split() {
    const app = await startApp({ real: true, settingsPatch: ONBOARDED });
    try {
      await capture('split', async page => {
        await launchShell(page, app);
        await page.keyboard.press('Alt+D');
        await page.locator('.pane').nth(1).waitFor({ timeout: 20000 });
        await page.waitForTimeout(900);
      });
    } finally {
      await app.stop();
    }
  },

  // Settings.
  async settings() {
    const app = await startApp({ real: true, settingsPatch: ONBOARDED });
    try {
      await capture('settings', async page => {
        await launchShell(page, app);
        await page.keyboard.press('Alt+S');
        await page.getByRole('complementary', { name: 'Settings' }).waitFor();
      });
    } finally {
      await app.stop();
    }
  },

  // The shortcut sheet.
  async shortcuts() {
    const app = await startApp({ real: true, settingsPatch: ONBOARDED });
    try {
      await capture('shortcuts', async page => {
        await launchShell(page, app);
        await page.keyboard.press('F1');
        await page.waitForTimeout(700);
      });
    } finally {
      await app.stop();
    }
  },
};

const only = process.argv[2];
await mkdir(OUT, { recursive: true });

if (only) {
  await CAPTURES[only]();
} else {
  const failed = [];
  for (const name of Object.keys(CAPTURES)) {
    const code = await new Promise(resolve => {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), name], { stdio: 'inherit' });
      child.once('exit', resolve);
    });
    if (code !== 0) failed.push(name);
  }
  if (failed.length) {
    console.error('screenshots that failed: ' + failed.join(', '));
    process.exit(1);
  }
}
