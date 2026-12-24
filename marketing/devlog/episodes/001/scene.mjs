// Episode 1: the same commands, typed into the app before and after #191.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function prepare(dir) {
  await mkdir(join(dir, 'engines'), { recursive: true });
  const put = (name, text, mode = 0o644) => writeFile(join(dir, name), text, { mode });
  await put('README.md', '# Pizza Rocket\nDelivery in 30 minutes or it leaves orbit.\n');
  await put('launch.sh', '#!/bin/sh\necho "please do not run me from a video"\n', 0o755);
  await put('toppings.json', '{"pineapple":"classified"}\n');
  await put('.rc', "PS1='\\[\\e[1;35m\\]pizza-rocket\\[\\e[0m\\] \\[\\e[36m\\]$\\[\\e[0m\\] '\nexport LC_ALL=C.UTF-8 TERM=xterm-256color\nunset HISTFILE\nalias ls='ls -g --no-group --time-style=+%H:%M --color=always'\nalias preflight='cat .preflight'\n");
  const e = '\x1b[';
  await put('.preflight', [
    `${e}1mPIZZA ROCKET PREFLIGHT${e}0m`,
    `${e}32m  PASS ${e}0m oven temperature`,
    `${e}32m  PASS ${e}0m cheese integrity`,
    `${e}31m  FAIL ${e}0m pineapple approval`,
    `${e}33m  WARN ${e}0m pilot is a cat`,
    `${e}7m 3 of 4 systems edible ${e}0m`, '',
  ].join('\n'));
}

export async function play({ page, type, wait, mark }) {
  await page.locator('.xterm').first().click();
  await wait(600);
  mark('ls'); await type('ls -l'); await wait(1400);
  mark('preflight'); await type('preflight'); await wait(2200);
  mark('link'); await type('find ./README.md'); await wait(1200);
  // Hover then click the path in the last output row that holds it.
  const at = await page.evaluate(() => {
    const screen = document.querySelector('.xterm-screen').getBoundingClientRect();
    const rows = [...document.querySelectorAll('.xterm-rows > div')];
    const i = rows.findLastIndex(r => r.textContent.trim().startsWith('./README.md'));
    return i < 0 ? null : { x: screen.left + 60, y: screen.top + (i + 0.5) * screen.height / rows.length, i };
  });
  if (at) {
    await page.mouse.move(at.x + 500, at.y + 90); await page.mouse.move(at.x, at.y, { steps: 25 });
    mark('hover'); await wait(1000);
    await page.mouse.click(at.x, at.y); mark('click'); await wait(2600);
  }
  mark('end');
}
