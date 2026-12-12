import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

// Run each independent check even when an earlier design target was missed.
// Remote calls and writes are never implicit in the offline report.
const python = process.env.VISION_PYTHON || (existsSync('.venv/bin/python') ? '.venv/bin/python' : 'python3.11');
const jobs = [
  ['node_modules/vitest/vitest.mjs', 'run', '--exclude', 'tests/motion.integration.test.ts', '--reporter=verbose', '--silent=false'],
  ['scripts/check-messages.mjs'],
  ['--import', 'tsx', 'scripts/rehearse.ts'],
  ['-m', 'pytest', '-q', 'vision'],
  ['vision/evaluate.py'],
  ['scripts/motion.mjs', 'test'],
];
if (process.argv.includes('--services')) {
  jobs.push(['--import', 'tsx', 'scripts/services.ts', 'parity'], ['--import', 'tsx', 'scripts/online-demo.ts']);
} else {
  console.log('Local checks including Python HTTP on loopback. --services additionally checks Neo4j parity and calls Nebius.');
}
for (const args of jobs) {
  const command = args[0] === '-m' || args[0].endsWith('.py') ? python : process.execPath;
  const result = spawnSync(command, args, { stdio: 'inherit',
    env: { ...process.env, OBUZABE_ACCEPTANCE: '1', PYTEST_DISABLE_PLUGIN_AUTOLOAD: '1' } });
  if (result.status !== 0) {
    if (result.error) console.error('Cannot start', args[0]);
    process.exitCode = 1;
  }
}
