#!/usr/bin/env node
// The package's entry point.
//
// `src/server.js` is a module that also runs itself when executed directly; this exists so that an
// installed package has an executable with a shebang and a surface a user can discover without
// reading the source. It starts exactly what running the server file starts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { main } from '../src/server.js';

const args = process.argv.slice(2);

if (args.includes('--version') || args.includes('-v')) {
  const pkg = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'));
  process.stdout.write(`${pkg.version}\n`);
  process.exit(0);
}

if (args.includes('--help') || args.includes('-h')) {
  process.stdout.write(
    [
      'sentiora-terminal — JSON-RPC terminal runtime',
      '',
      'Usage:',
      '  sentiora                 JSON-RPC over stdin/stdout',
      '  sentiora --socket <path> also listen on a local socket or named pipe',
      '  sentiora --version       print the version',
      '  sentiora --help          print this message',
      '',
      'See docs/decisions/0010-releases-and-distribution.md for release status.',
      '',
    ].join('\n'),
  );
  process.exit(0);
}

main(args);
