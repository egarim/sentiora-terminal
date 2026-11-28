// The remaining interaction behaviours #19 names: splits, pane focus, settings persistence and
// process exit. Each is driven the way a person would drive it — a keyboard shortcut, a click, a
// typed line — against the real bridge.
//
// Sessions are launched through onboarding rather than relying on the app's boot tab: that tab is a
// convenience with its own timing, and a test that depends on it measures the convenience.
import { test, expect } from '@playwright/test';
import { startApp } from './harness.mjs';

/** Opens the app and launches the default shell from the first-run screen. */
async function launch(page, app) {
  await page.goto(app.launchUrl);
  await page.getByRole('button', { name: 'Launch terminal' }).click();
  await expect(page.locator('.pane')).toHaveCount(1, { timeout: 30000 });
}

test('E2E-13 Alt+D splits the pane and focuses the new one', async ({ page }) => {
  // Real runtime: the fake runtime renders a tab but no terminal pane.
  //
  // This test exists because of a real defect: `splitPane` generated a leaf id separately from
  // `insertSplit`, so `activeLeafId` pointed at a pane that did not exist -- a split with no
  // focused pane, and the next keystroke went nowhere.
  const app = await startApp({ real: true });
  try {
    await launch(page, app);
    const before = await page.locator('.pane--active').getAttribute('data-leaf-id');
    expect(before).toBeTruthy();

    await page.keyboard.press('Alt+D');

    await expect(page.locator('.pane')).toHaveCount(2, { timeout: 20000 });
    await expect(page.getByRole('tab')).toHaveAttribute('aria-label', /2 panes/);
    // Exactly one pane is active, and it is NOT the one that was active before the split.
    await expect(page.locator('.pane--active')).toHaveCount(1);
    await expect.poll(async () => page.locator('.pane--active').getAttribute('data-leaf-id')).not.toBe(before);
    // And the keyboard is in it: a highlighted pane that does not hold focus is the defect above.
    await expect.poll(async () => page.evaluate(() => document.activeElement?.className ?? '')).toContain('xterm-helper-textarea');
  } finally {
    await app.stop();
  }
});

test('E2E-14 the focus shortcut moves focus between split panes', async ({ page }) => {
  const app = await startApp({ real: true });
  try {
    await launch(page, app);
    await page.keyboard.press('Alt+D');
    await expect(page.locator('.pane')).toHaveCount(2, { timeout: 20000 });

    const active = page.locator('.pane--active');
    const before = await active.getAttribute('data-leaf-id');
    expect(before).toBeTruthy();

    await page.keyboard.press('Alt+Shift+ArrowLeft');
    await expect.poll(async () => active.getAttribute('data-leaf-id'), { timeout: 20000 }).not.toBe(before);

    // And back: focus movement is not a one-way cycle.
    const moved = await active.getAttribute('data-leaf-id');
    await page.keyboard.press('Alt+Shift+ArrowRight');
    await expect.poll(async () => active.getAttribute('data-leaf-id'), { timeout: 20000 }).not.toBe(moved);
  } finally {
    await app.stop();
  }
});
test('E2E-15 a settings change persists across a reopen', async ({ page }) => {
  const app = await startApp({ real: true });
  const auth = { authorization: 'Bearer ' + app.token };
  try {
    await launch(page, app);
    await page.keyboard.press('Alt+S');
    const panel = page.getByRole('complementary', { name: 'Settings' });
    await expect(panel).toBeVisible();

    const toggle = panel.getByRole('checkbox', { name: /Screen-reader mode/ });
    await expect(toggle).not.toBeChecked();
    await toggle.click();

    // Stored, not just rendered: the server is the source of truth across a reopen.
    await expect.poll(async () => {
      const response = await page.request.get(app.url + '/api/settings', { headers: auth });
      return (await response.json()).settings.accessibility.screenReaderMode;
    }, { timeout: 20000 }).toBe(true);

    // Close the panel, then re-enter the app with the launch URL (the token is deliberately stripped
    // from the URL, so a bare reload lands on the no-token gate).
    await page.keyboard.press('Alt+S');
    await expect(panel).toHaveCount(0);
    await page.goto(app.launchUrl);
    await expect(page.locator('.pane')).toHaveCount(1, { timeout: 30000 });

    await page.keyboard.press('Alt+S');
    await expect(panel.getByRole('checkbox', { name: /Screen-reader mode/ })).toBeChecked({ timeout: 20000 });
  } finally {
    await app.stop();
  }
});
test('E2E-16 a shell that exits reports its exit code in the status bar', async ({ page }) => {
  // Real runtime: the point is a process that actually ends.
  const app = await startApp({ real: true });
  try {
    await launch(page, app);
    const pane = page.locator('.pane');
    await pane.click();
    await page.keyboard.type('exit');
    await page.keyboard.press('Enter');

    // The chip is rendered from the observation, so this is the whole path: child exits, runtime
    // reports it, bridge forwards it, status bar shows it. Scoped to the status bar: several
    // elements carry role="status" and a strict locator would be ambiguous.
    const status = page.locator('footer.statusbar');
    await expect(status).toContainText(/exit \d+/, { timeout: 30000 });
  } finally {
    await app.stop();
  }
});

test('E2E-17 taking over displaces the agent and says so', async ({ page }) => {
  // Real runtime: the capability is minted by the runtime and the bridge holds it.
  const app = await startApp({ real: true });
  const auth = { authorization: 'Bearer ' + app.token };
  try {
    await launch(page, app);
    const statusbar = page.locator('footer.statusbar');
    await expect(statusbar).not.toContainText('you hold input');

    await page.getByRole('button', { name: 'Take over this terminal' }).click();

    // Visible consequence, not just a 200: the human can see the keyboard is theirs now.
    await expect(statusbar).toContainText('you hold input', { timeout: 20000 });

    // And the displaced owner is gone: the session's own mailbox still works, but the agent's
    // token would be refused. The UI cannot test the agent's token, so this checks the visible
    // state and that the session is still usable afterwards.
    const listed = await page.request.get(app.url + '/api/sessions', { headers: auth });
    const body = await listed.json();
    expect(body.sessions.some(entry => entry.takenOver === true)).toBe(true);
  } finally {
    await app.stop();
  }
});
