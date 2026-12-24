// Episode 3: the same settings and commands before and after the mascot was built.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const view = { width: 1100, height: 640, scale: 2, fontSize: 16 };
/** What a user gets by choosing "Living — reactive mascot" and ticking every box. */
export const settings = { animation: { enabled: true, preset: 'living', intensity: 1, layers: { mascot: true, particles: true, transitions: true } } };
const SNIPPET = fileURLToPath(new URL('../../../../shell-integration/bash', import.meta.url));

export async function prepare(dir) {
  await mkdir(dir, { recursive: true });
  const put = (name, text, mode = 0o644) => writeFile(join(dir, name), text, { mode });
  await put('bake', '#!/bin/bash\nfor p in 10 25 40 55 70 85 100; do printf "\\roven at %d%%" $p; sleep 0.3; done\nprintf "\\n\\e[32mcrust: perfect\\e[0m\\n"\n', 0o755);
  await put('launch', '#!/bin/bash\necho "fuel: tomato sauce"\nsleep 1.2\nprintf "\\e[31mabort: pilot is a cat\\e[0m\\n"\nexit 9\n', 0o755);
  await put('.rc', `PS1='\\[\\e[1;35m\\]rocket\\[\\e[0m\\] \\[\\e[36m\\]$\\[\\e[0m\\] '\nexport LC_ALL=C.UTF-8 TERM=xterm-256color\nunset HISTFILE\nPATH="$PWD:$PATH"\n. '${SNIPPET}'\n`);
}

export async function play({ page, type, wait, mark }) {
  await page.locator('.xterm').first().click();
  mark('idle'); await wait(1500);
  mark('bake'); await type('bake'); await wait(4800);
  mark('launch'); await type('launch'); await wait(5400);
  mark('exit'); await type('exit'); await wait(2500);
  mark('end');
}
