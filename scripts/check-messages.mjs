// Checks that messages/ja.json and messages/en.json have identical key sets,
// and that every literal key used as t('ns.key') in the code exists.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const load = (l) => JSON.parse(readFileSync(new URL(`../messages/${l}.json`, import.meta.url), 'utf8'));
const flat = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, `${p}${k}.`) : [`${p}${k}`]));
const ja = new Set(flat(load('ja')));
const en = new Set(flat(load('en')));
let bad = 0;
for (const k of ja) if (!en.has(k)) (bad++, console.error(`missing in en: ${k}`));
for (const k of en) if (!ja.has(k)) (bad++, console.error(`missing in ja: ${k}`));

const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(tsx?|mjs)$/.test(f)) files.push(p);
  }
};
for (const d of ['app', 'components', 'hooks', 'lib']) walk(new URL(`../${d}`, import.meta.url).pathname);

// each t('key') resolves against the nearest preceding `const t = useTranslations(ns?)`
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const defs = [...src.matchAll(/const (\w+) = useTranslations\((?:'([\w.]+)')?\)/g)].map((m) => ({ fn: m[1], prefix: m[2] ? `${m[2]}.` : '', at: m.index }));
  for (const fn of new Set(defs.map((d) => d.fn))) {
    for (const m of src.matchAll(new RegExp(`\\b${fn}\\('([\\w.]+)'`, 'g'))) {
      const def = defs.filter((d) => d.fn === fn && d.at < m.index).at(-1);
      if (!def) continue;
      const key = def.prefix + m[1];
      if (!ja.has(key)) (bad++, console.error(`unknown key ${key} in ${f.replace(process.cwd() + '/', '')}`));
    }
  }
}
if (bad) {
  console.error(`\n${bad} problem(s)`);
  process.exit(1);
}
console.log(`messages OK · ${ja.size} keys · ${files.length} files scanned`);
