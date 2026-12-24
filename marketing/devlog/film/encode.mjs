// Turns filmed frames into a constant 30 fps clip that keeps the scene's real timing.
//   node film/encode.mjs <film dir> <out.mp4>
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [dir, out] = process.argv.slice(2).map(path => resolve(path));
const frames = JSON.parse(readFileSync(join(dir, 'frames.json'), 'utf8'));
const { end } = JSON.parse(readFileSync(join(dir, 'marks.json'), 'utf8'));
const lines = frames.flatMap((frame, i) => [`file '${frame.file}'`, `duration ${(((frames[i + 1]?.t ?? end) - frame.t) / 1000).toFixed(3)}`]);
// The concat demuxer ignores the last duration unless the file is named again.
writeFileSync(join(dir, 'list.txt'), [...lines, `file '${frames.at(-1).file}'`].join('\n'));
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-i', join(dir, 'list.txt'), '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '14', '-g', '15', out], { stdio: 'inherit' });
