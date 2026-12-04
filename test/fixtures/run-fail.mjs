// T-SEN-08: a command that fails with a distinctive exit code, so a run that reported a generic
// failure (1) or the shell's own status could not pass for the child's.
process.stdout.write('RUN_FAIL\n');
process.exitCode = 7;
