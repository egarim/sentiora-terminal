// The mascot end to end (#7): a real bash reports exit codes, and the creature on the page reacts.
import { test, expect } from '@playwright/test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startApp } from './harness.mjs';

const BASH = ['/bin/bash', '/usr/bin/bash'].find(path => existsSync(path));
const SNIPPET = fileURLToPath(new URL('../../../shell-integration/bash', import.meta.url));
const LIVING = { onboarding: { completed: true }, animation: { enabled: true, preset: 'living', layers: { mascot: true } } };
test.skip(process.platform === 'win32' || !BASH, 'needs a POSIX bash');

async function open(page, settingsPatch) {
  const app = await startApp({ real: true, settingsPatch });
  const create = app.backend.bridge.create.bind(app.backend.bridge);
  app.backend.bridge.create = options => create({ ...options, command: BASH, args: ['--noprofile', '--rcfile', SNIPPET, '-i'], shell: { id: 'bash', family: 'bash', promptPattern: null } });
  await page.goto(app.launchUrl);
  await expect(page.locator('.xterm-rows')).toContainText(/[$#]/, { timeout: 30000 });
  await page.locator('.xterm').first().click();
  return app;
}
const run = async (page, line) => { await page.keyboard.type(line); await page.keyboard.press('Enter'); };

test('E2E-23 the mascot reacts to real exit codes, and the status bar says it in words', async ({ page }) => {
  const app = await open(page, LIVING);
  try {
    const mascot = page.locator('.mascot'), status = page.getByRole('status');
    await expect(mascot).toHaveAttribute('data-mood', 'idle');
    await run(page, 'sleep 2; exit_with() { return $1; }; exit_with 9');
    await expect(mascot).toHaveAttribute('data-mood', 'working');
    await expect(status).toContainText('command running');
    await expect(mascot).toHaveAttribute('data-mood', 'shocked', { timeout: 10000 });
    await expect(status).toContainText('last command: exit 9');
    await expect(mascot).toHaveAttribute('data-mood', 'idle', { timeout: 10000 });
    await run(page, 'true');
    await expect(mascot).toHaveAttribute('data-mood', 'happy');
    await expect(status).toContainText('last command: exit 0');
    await run(page, 'exit');
    await expect(mascot).toHaveAttribute('data-mood', 'asleep', { timeout: 10000 });
  } finally {
    await app.stop();
  }
});

test('E2E-24 there is no mascot by default, nor when the system asks for reduced motion', async ({ page }) => {
  const app = await open(page, { onboarding: { completed: true } });
  try {
    await run(page, 'false');
    await expect(page.getByRole('status')).toContainText('last command: exit 1');
    await expect(page.locator('.mascot')).toHaveCount(0);

    // Turned on the way a user would, and the preset alone does not override the main switch.
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByLabel('Preset').selectOption('living');
    await expect(page.getByRole('checkbox', { name: 'Mascot', exact: true })).toBeChecked();
    await expect(page.locator('.mascot')).toHaveCount(0);
    // Not check(): the box follows the saved setting, a moment after the click.
    await page.getByLabel('Enable animation').click();
    await expect(page.locator('.mascot')).toBeVisible();

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect(page.locator('.mascot')).toHaveCount(0);
  } finally {
    await app.stop();
  }
});
