// Command blocks end to end (T-SEN-13): a real bash that sources the shipped snippet, through the
// real runtime and bridge, to the list a user reads. The parts passed their own tests for weeks
// while nothing joined them, so this one has no stand-in for any of them.
import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startApp } from './harness.mjs';

const BASH = ['/bin/bash', '/usr/bin/bash'].find(path => existsSync(path));
const SNIPPET = fileURLToPath(new URL('../../../shell-integration/bash', import.meta.url));
test.skip(process.platform === 'win32' || !BASH, 'needs a POSIX bash');

/** The UI may only pick a catalogued shell, so the profile a user would edit is chosen here. */
async function startWithBash(args) {
  const app = await startApp({ real: true, settingsPatch: { onboarding: { completed: true } } });
  const create = app.backend.bridge.create.bind(app.backend.bridge);
  app.backend.bridge.create = options => create({ ...options, command: BASH, args, shell: { id: 'bash', family: 'bash', promptPattern: null } });
  return app;
}

async function type(page, line) {
  await page.locator('.xterm').first().click();
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
}

test('E2E-21 commands are listed with exit codes while the terminal stays usable', async ({ page }) => {
  const app = await startWithBash(['--noprofile', '--rcfile', SNIPPET, '-i']);
  try {
    await page.goto(app.launchUrl);
    await expect(page.locator('.xterm-rows')).toContainText(/[$#]/, { timeout: 30000 });
    await type(page, 'echo $((40+2))');
    await page.keyboard.press('Alt+B');
    const list = page.getByRole('region', { name: /^Commands in/ });
    await expect(list.getByRole('article', { name: 'echo $((40+2)), exit 0' })).toContainText('42', { timeout: 20000 });

    // Typing with the list open: the terminal is still there, and the list follows it.
    await type(page, 'false');
    await expect(list.getByRole('article', { name: 'false, exit 1' })).toBeVisible({ timeout: 20000 });
    await expect(page.locator('.pane__terminal')).toBeVisible();

    await type(page, 'sleep 30');
    await expect(list.getByRole('article', { name: 'sleep 30, running' })).toBeVisible({ timeout: 20000 });

    await page.keyboard.press('Alt+B');
    await expect(list).toHaveCount(0);
  } finally {
    await app.stop();
  }
});

test('E2E-22 a shell without the marks says which line turns them on', async ({ page }) => {
  const app = await startWithBash(['--noprofile', '--norc', '-i']);
  try {
    await page.goto(app.launchUrl);
    await page.locator('.pane').first().waitFor({ timeout: 30000 });
    await page.getByRole('button', { name: 'Show commands' }).click();
    const list = page.getByRole('region', { name: /^Commands in/ });
    await expect(list).toContainText('~/.bashrc', { timeout: 20000 });
    await expect(list.locator('.commands__setup')).toHaveText(`. '${SNIPPET}'`);
  } finally {
    await app.stop();
  }
});
