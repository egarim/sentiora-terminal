// Episode 3, second clip: choosing the preset that promises a mascot.
export { prepare, view } from './scene.mjs';
export const settings = { animation: { enabled: true, preset: 'professional', layers: { mascot: false, particles: false, transitions: true } } };

export async function play({ page, wait, mark }) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Preset').scrollIntoViewIfNeeded();
  await page.getByText('UI transitions').scrollIntoViewIfNeeded();
  await wait(1200);
  mark('choose'); await page.getByLabel('Preset').selectOption('living');
  await wait(3500);
  mark('end');
}
