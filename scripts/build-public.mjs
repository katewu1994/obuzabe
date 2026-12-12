import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// The isolated app excludes private routes, API handlers, .env files and
// local data by default. Only deploy the final export.
const sources = [
  'package.json', 'tsconfig.json', 'next.config.ts', 'i18n', 'messages',
  'app/layout.tsx', 'app/globals.css', 'app/icon.svg', 'app/apple-icon.png',
  'app/[locale]/layout.tsx', 'app/[locale]/page.tsx',
  'app/[locale]/route/[id]/page.tsx', 'app/[locale]/route/[id]/compare/page.tsx',
  'components/compare', 'components/reader', 'components/setup', 'components/ui', 'components/wall',
  'hooks/useAgentRun.ts', 'hooks/usePlayback.ts',
  'lib/agent/coach.ts', 'lib/agent/policy.ts', 'lib/api.ts', 'lib/body', 'lib/contracts.ts',
  'lib/labels.ts', 'lib/planner', 'lib/publicDemo', 'lib/types.ts', 'lib/vision', 'lib/wall.ts',
  'data/routes', 'data/truth/wall.json', 'data/wall/wall.refined.json',
  'public/obuzabe.svg', 'public/wall/wall.jpg',
];
const work = await mkdtemp(join(await realpath(tmpdir()), 'obuzabe-build-'));
try {
  for (const path of sources) await cp(path, join(work, path), { recursive: true });
  await symlink(resolve('node_modules'), join(work, 'node_modules'), 'junction');
  execFileSync(process.execPath, [resolve('node_modules/next/dist/bin/next'), 'build', '--webpack'], {
    cwd: work, stdio: 'inherit',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_STATIC_DEMO: '1' },
  });

  const out = join(work, 'out');
  const files = await readdir(out, { recursive: true });
  for (const file of files) {
    if (/(^|\/)(api|admin|history|\.env[^/]*|\.vercel|local-memory)([./]|$)/.test(file) || file.endsWith('.map')) {
      throw new Error('Unexpected public output ' + file);
    }
  }
  for (const locale of ['ja', 'en']) {
    if (!files.includes(locale + '.html') || !files.includes(locale + '/route/coral/compare.html')) {
      throw new Error('Incomplete export for ' + locale);
    }
  }
  await writeFile(join(out, 'vercel.json'), JSON.stringify({
    cleanUrls: true,
    redirects: [{ source: '/', destination: '/ja', permanent: false }],
    headers: [{ source: '/(.*)', headers: [
      { key: 'Content-Security-Policy', value: "connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'" },
      { key: 'Referrer-Policy', value: 'no-referrer' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
    ] }],
  }, null, 2));
  await mkdir('out', { recursive: true });
  const dest = await mkdtemp(resolve('out/public-'));
  await cp(out, dest, { recursive: true });
  console.log('Static site:', dest);
} finally {
  await rm(work, { recursive: true, force: true });
}
