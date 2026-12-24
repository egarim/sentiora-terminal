// Episode 2: the same commands before and after command blocks were connected.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const view = { width: 1100, height: 640, scale: 2, fontSize: 16 };
const SNIPPET = fileURLToPath(new URL('../../../../shell-integration/bash', import.meta.url));

export async function prepare(dir) {
  await mkdir(dir, { recursive: true });
  const put = (name, text, mode = 0o644) => writeFile(join(dir, name), text, { mode });
  await put('bake', '#!/bin/bash\nfor p in 10 25 40 55 70 85 100; do printf "\\roven at %d%%" $p; sleep 0.18; done\nprintf "\\n\\e[32mcrust: perfect\\e[0m\\n"\n', 0o755);
  await put('launch', '#!/bin/bash\necho "fuel: tomato sauce"\nsleep 0.4\nprintf "\\e[31mabort: pilot is a cat\\e[0m\\n"\nexit 9\n', 0o755);
  await put('land', '#!/bin/bash\necho "landed on: the neighbor"\n', 0o755);
  // The shipped snippet, sourced the way a user would from ~/.bashrc.
  await put('.rc', `PS1='\\[\\e[1;35m\\]rocket\\[\\e[0m\\] \\[\\e[36m\\]$\\[\\e[0m\\] '\nexport LC_ALL=C.UTF-8 TERM=xterm-256color\nunset HISTFILE\nPATH="$PWD:$PATH"\n. '${SNIPPET}'\n`);
}

export async function play({ page, type, wait, mark }) {
  await page.locator('.xterm').first().click();
  await wait(700);
  const list = page.getByRole('button', { name: 'Show commands' });
  if (await list.count()) { mark('open'); await page.keyboard.press('Alt+B'); await wait(1300); }
  mark('bake');
  // A typo, corrected: the list has to show the command, not the keys.
  await type('bakke', { enter: false }); await wait(450);
  await page.keyboard.press('Backspace'); await wait(150); await page.keyboard.press('Backspace'); await wait(250);
  await type('e'); await wait(2700);
  mark('launch'); await type('launch'); await wait(2200);
  mark('land'); await type('land'); await wait(2600);
  mark('end');
}
