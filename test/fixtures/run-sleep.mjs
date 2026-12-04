// T-SEN-08: a command that outlives any short terminal.run timeout.
process.stdout.write('RUN_SLEEP\n');
setTimeout(() => { process.stdout.write('RUN_SLEEP_DONE\n'); }, 30000);
