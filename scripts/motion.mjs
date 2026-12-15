import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2];
if (!['serve', 'dev', 'vision', 'test', 'rehearse'].includes(mode)) throw new Error('Expected serve, dev, vision, test or rehearse');
const root = fileURLToPath(new URL('../', import.meta.url));
const venv = fileURLToPath(new URL('../.venv/bin/python', import.meta.url));
const python = (mode === 'vision' && process.env.VISION_PYTHON) || process.env.MOTION_PYTHON || (existsSync(venv) ? venv : 'python3.11');
const host = '127.0.0.1';
const port = mode === 'test' ? '18045' : mode === 'rehearse' ? '18046' : '8042';
const url = `http://${host}:${port}`;
const token = mode === 'serve' ? process.env.MOTION_SERVICE_TOKEN?.trim() ?? '' : randomBytes(32).toString('hex');

// Python and integration tests only need the local runtime, never account credentials.
const localEnv = {};
if (mode === 'vision') localEnv.VISION_PROFILE = process.env.VISION_PROFILE || 'auto';
for (const key of ['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'SystemRoot', 'USERPROFILE']) {
  if (process.env[key]) localEnv[key] = process.env[key];
}
const grouped = process.platform !== 'win32';
const children = new Set();
let stopping = false;
let startupTimer;

function stop(code) {
  if (stopping) return;
  stopping = true;
  clearTimeout(startupTimer);
  process.exitCode = code;
  // Next and Vitest start workers. Signal only our own process groups.
  function signalAll(signal) {
    for (const child of children) {
      if (!child.pid) continue;
      try {
        if (grouped) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch (error) {
        if (error.code !== 'ESRCH') console.error('Cannot stop child process', error.code);
      }
    }
  }
  signalAll('SIGTERM');
  setTimeout(() => signalAll('SIGKILL'), 4000).unref();
}

process.on('SIGINT', () => stop(130));
process.on('SIGTERM', () => stop(143));
process.on('SIGHUP', () => stop(129));

function launch(command, args, env, onExit = stop, watchStartup = false) {
  const child = spawn(command, args, {
    cwd: root, env, detached: grouped,
    stdio: ['inherit', 'inherit', watchStartup ? 'pipe' : 'inherit'],
  });
  children.add(child);
  child.once('error', error => {
    console.error('Cannot start', command, error.code);
    stop(1);
  });
  child.once('exit', code => {
    children.delete(child);
    if (!stopping) onExit(code ?? 1);
  });
  return child;
}

function startClient() {
  if (mode === 'rehearse') {
    launch(process.execPath, ['--import', 'tsx', 'scripts/online-demo.ts', '--full'],
      { ...process.env, MOTION_SERVICE_URL: url, MOTION_SERVICE_TOKEN: token });
  } else if (mode === 'test') {
    const env = { ...localEnv, MOTION_TEST_URL: url, MOTION_TEST_TOKEN: token };
    if (process.env.OBUZABE_CACHE_DIR) env.OBUZABE_CACHE_DIR = process.env.OBUZABE_CACHE_DIR;
    launch(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', 'tests/motion.integration.test.ts'], env);
  } else {
    launch(process.execPath, ['node_modules/next/dist/bin/next', 'dev', '--hostname', host, ...process.argv.slice(3)],
      { ...process.env, MOTION_SERVICE_URL: url, MOTION_SERVICE_TOKEN: token,
        ...(mode === 'vision' ? { PYTHON_API_URL: url } : {}) });
  }
}

function startServer() {
  const paired = mode !== 'serve';
  const server = launch(python, [
    '-m', 'uvicorn', mode === 'vision' ? 'backend:app' : 'services.motion.main:app',
    '--host', host, '--port', port, '--no-use-colors',
  ], { ...localEnv, MOTION_SERVICE_TOKEN: token }, code => stop(paired ? code || 1 : code), paired);
  if (!paired) return;
  // Uvicorn emits this only after binding. A port probe could accept an unrelated listener.
  startupTimer = setTimeout(() => {
    console.error('Motion service did not start within 15 seconds');
    stop(1);
  }, 15_000);
  createInterface({ input: server.stderr }).on('line', line => {
    console.error(line);
    if (!stopping && startupTimer && line.includes(`Uvicorn running on ${url} `)) {
      clearTimeout(startupTimer);
      startupTimer = undefined;
      startClient();
    }
  });
}

if (mode === 'test') {
  launch(python, ['-m', 'pytest', 'services/motion/tests'],
    { ...localEnv, PYTEST_DISABLE_PLUGIN_AUTOLOAD: '1' }, code => code ? stop(code) : startServer());
} else {
  startServer();
}
