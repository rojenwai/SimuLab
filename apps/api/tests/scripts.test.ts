import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scripts } from '../../../package.json';

vi.mock('node:child_process', () => ({ spawnSync: vi.fn(() => ({ status: 0 })) }));

const cwd = fileURLToPath(new URL('../', import.meta.url));
const options = { cwd, stdio: 'inherit' };

afterEach(() => {
  vi.clearAllMocks();
  vi.doUnmock('node:process');
  vi.resetModules();
});

describe.each([
  ['win32', 'python', 'Scripts/python.exe'],
  ['darwin', 'python3', 'bin/python'],
  ['linux', 'python3', 'bin/python'],
])('gallery API scripts on %s', (platform, systemPython, venvPython) => {
  it.each([
    ['api:setup', ['-m', 'pip', 'install', '-r', 'requirements-dev.txt']],
    ['api', ['-m', 'uvicorn', 'simulab_api.main:app', '--port', '8000', '--reload']],
    ['api:test', ['-m', 'pytest', 'tests/', '-q']],
  ] as const)('runs %s inside the API virtual environment', async (name, args) => {
    const argv = scripts[name].split(' ');
    expect(argv.slice(0, 2)).toEqual(['node', 'apps/api/python.mjs']);
    vi.doMock('node:process', () => ({ argv, platform }));
    await import('../python.mjs');

    expect(spawnSync).toHaveBeenCalledTimes(name === 'api:setup' ? 2 : 1);
    if (name === 'api:setup') {
      expect(spawnSync).toHaveBeenNthCalledWith(1, systemPython, ['-m', 'venv', '.venv'], options);
    }
    expect(spawnSync).toHaveBeenLastCalledWith(join(cwd, '.venv', venvPython), args, options);
  });
});
