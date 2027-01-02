import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { argv, exit, platform } from 'node:process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const windows = platform === 'win32';
const python = join(cwd, '.venv', windows ? 'Scripts/python.exe' : 'bin/python');

function run(command, args) {
  const { error, status } = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (error) console.error(error.message);
  if (status !== 0) exit(status ?? 1);
}

const args = argv.slice(2);
if (args[0] === '--setup') {
  args.shift();
  run(windows ? 'python' : 'python3', ['-m', 'venv', '.venv']);
}
run(python, args);
