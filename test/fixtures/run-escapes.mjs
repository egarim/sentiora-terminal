// T-SEN-08: colour escapes and a bare carriage return. terminal.run's plainText must carry the
// words, not the escapes, and the overwrite must be resolved rather than left as a lone `\r`.
process.stdout.write('\x1b[31mred\x1b[0m \x1b[1;32mgreen\x1b[0m\n');
process.stdout.write('progress 10%\rprogress 100%\n');
process.stdout.write('RUN_ESCAPES_DONE\n');
