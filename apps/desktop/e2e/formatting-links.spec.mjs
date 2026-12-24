// #191 end to end: colours and path links, from a REAL child process to the rendered page.
//
// T-SEN-11 and T-SEN-12 each tested their own pieces against stand-ins and passed while nothing
// connected them: the runtime never sent styled rows and nothing registered the link provider. So
// these start at the shell and end at the DOM, with no stand-in for anything in between except the
// final "open", which would launch an application on the machine running the tests.
import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startApp } from './harness.mjs';

const ONBOARDED = { onboarding: { completed: true } };
const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

async function openShell(page, app) {
  await page.goto(app.launchUrl);
  await page.locator('.pane').first().waitFor({ timeout: 30000 });
  await page.locator('.xterm').first().click();
}

/** Runs a line of JavaScript in the shell: the same command line works in bash, zsh and PowerShell. */
async function runNode(page, source) {
  await page.keyboard.type(`node -e "${source}"`);
  await page.keyboard.press('Enter');
}

/** Clicks the first cells of the output row that is exactly `text`. */
async function clickRow(page, text) {
  const row = page.locator('.xterm-rows > div').filter({ hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) }).first();
  await expect(row).toBeVisible({ timeout: 30000 });
  const box = await row.boundingBox();
  const at = { x: box.x + 20, y: box.y + box.height / 2 };
  // xterm resolves links on hover, so the pointer has to arrive before it clicks.
  await page.mouse.move(at.x + 60, at.y);
  await page.mouse.move(at.x, at.y, { steps: 5 });
  await expect(page.locator('.xterm.xterm-cursor-pointer, .xterm-cursor-pointer').first()).toBeAttached({ timeout: 10000 });
  await page.mouse.click(at.x, at.y);
}

test('E2E-18 colour printed by a real process is painted, and cleared when the text stays', async ({ page }) => {
  const app = await startApp({ real: true, settingsPatch: ONBOARDED });
  try {
    await openShell(page, app);
    // Red, then the same word on the same row in the default colour two seconds later.
    await runNode(page, "const e=String.fromCharCode(27),w='CRIM'+'SON';process.stdout.write(e+'[31m'+w+e+'[0m');setTimeout(()=>console.log(String.fromCharCode(13)+w),2000)");
    const red = page.locator('.xterm-rows .xterm-fg-1', { hasText: 'CRIMSON' });
    await expect(red).toBeVisible({ timeout: 30000 });
    await expect(red).toHaveCount(0, { timeout: 15000 });
    await expect(page.locator('.xterm-rows > div', { hasText: 'CRIMSON' }).first()).toBeVisible();
  } finally {
    await app.stop();
  }
});

test('E2E-19 a printed relative path opens a menu with both actions', async ({ page }) => {
  const app = await startApp({ real: true, settingsPatch: ONBOARDED });
  const opened = [];
  await page.route('**/api/fs/open', async route => {
    opened.push(route.request().postDataJSON().path);
    await route.fulfill({ json: { opened: opened.at(-1) } });
  });
  try {
    await openShell(page, app);
    await runNode(page, "console.log(['docs','release','readiness.md'].join('/'))");
    await clickRow(page, 'docs/release/readiness.md');
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveText(['Open file', 'Open folder']);
    await menu.getByRole('menuitem', { name: 'Open file' }).click();
    await expect(menu).toHaveCount(0);
    expect(opened).toEqual([join(ROOT, 'docs/release/readiness.md')]);
  } finally {
    await app.stop();
  }
});

test('E2E-20 a printed script offers its folder and never itself', async ({ page }) => {
  const app = await startApp({ real: true, settingsPatch: ONBOARDED });
  try {
    await openShell(page, app);
    await runNode(page, "console.log(['scripts','verify.mjs'].join('/'))");
    await clickRow(page, 'scripts/verify.mjs');
    await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Open folder']);
  } finally {
    await app.stop();
  }
});
