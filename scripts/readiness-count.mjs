// Regenerates the test count in docs/release/readiness.md from a real run.
//
// The number drifted four times in one session because it was a literal a human had to remember
// to edit (#150). This makes it true by construction: run the suites, sum what node reports, and
// rewrite the one claim that cites the total.
//
//   node scripts/readiness-count.mjs           # rewrite the document
//   node scripts/readiness-count.mjs --check   # fail if the document disagrees with the run
//
// `--check` is the form CI should use, so a stale number fails a build rather than a reader.

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DOC = fileURLToPath(new URL('../docs/release/readiness.md', import.meta.url));
const check = process.argv.includes('--check');

// The suite command the document describes. Running it is the point: a count derived from the
// scripts' declarations would drift the first time a test is generated in a loop.
const run = spawnSync('npm', ['test'], { encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 });
const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;

if (run.status !== 0) {
  console.error(`readiness-count: \`npm test\` exited ${run.status}; refusing to write a number from a red run.`);
  console.error(output.split('\n').filter(l => /not ok|✖ |ℹ fail [1-9]/.test(l)).slice(0, 10).join('\n'));
  process.exit(1);
}

const sums = [...output.matchAll(/^ℹ pass (\d+)$/gm)].map(m => Number(m[1]));
const fails = [...output.matchAll(/^ℹ fail (\d+)$/gm)].map(m => Number(m[1]));
const skipped = [...output.matchAll(/^ℹ skipped (\d+)$/gm)].map(m => Number(m[1]));
if (sums.length === 0) {
  console.error('readiness-count: `npm test` printed no "ℹ pass N" lines; refusing to guess.');
  process.exit(1);
}

const total = sums.reduce((a, b) => a + b, 0);
const failed = fails.reduce((a, b) => a + b, 0);
const skippedTotal = skipped.reduce((a, b) => a + b, 0);
if (failed !== 0) {
  console.error(`readiness-count: ${failed} failing test(s); refusing to record a passing count.`);
  process.exit(1);
}

const doc = readFileSync(DOC, 'utf8');
const claim = /\*\*\d+ passing, 0 failing locally \((\d+) \+ (\d+) skipped on Windows CI/;
if (!claim.test(doc)) {
  console.error('readiness-count: the claim line is not in the shape this script rewrites; update the script and the document together.');
  process.exit(1);
}

// The skipped figure is CI-only: a local run reports none, because the two skipped cells depend on
// SENTIORA_FAULT_FILL=0. Deriving it locally would write "0 skipped" and quietly lose the fact.
const existingSkipped = Number(doc.match(claim)[2]);
const skippedForDoc = skippedTotal > 0 ? skippedTotal : existingSkipped;
const wanted = `**${total} passing, 0 failing locally (${total - skippedForDoc} + ${skippedForDoc} skipped on Windows CI`;
let next = doc.replace(claim, wanted);

// The same line carries a per-suite breakdown, which drifts for the same reason. The order is
// `npm test`'s order, and a mismatch means the suites were reordered -- refuse rather than mislabel.
const breakdown = /— unit \d+, native \d+, server \d+, fault \d+, agent \d+, desktop \d+/;
const names = ['unit', 'native', 'server', 'fault', 'agent', 'desktop'];
if (sums.length !== names.length) {
  console.error(`readiness-count: expected ${names.length} suites, the run printed ${sums.length}; update the script and the document together.`);
  process.exit(1);
}
if (!breakdown.test(next)) {
  console.error('readiness-count: the per-suite breakdown is not in the shape this script rewrites.');
  process.exit(1);
}
next = next.replace(breakdown, `— ${names.map((name, i) => `${name} ${sums[i]}`).join(', ')}`);
const current = doc.match(claim)[0];

if (check) {
  if (next !== doc) {
    console.error(`readiness-count: the document says "${current}", the run says "${wanted}".`);
    console.error('Run `node scripts/readiness-count.mjs` and commit the result.');
    process.exit(1);
  }
  console.log(`readiness-count: OK — ${total} passing, ${skippedTotal} skipped, matches the document.`);
  process.exit(0);
}

writeFileSync(DOC, next);
console.log(`readiness-count: wrote "${wanted}" (was "${current}").`);
