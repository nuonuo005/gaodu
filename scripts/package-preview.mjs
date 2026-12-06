import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'preview');
const staging = await mkdtemp(join(tmpdir(), 'gaodu-'));
await mkdir(out, { recursive: true });

async function packageApp(app, label, dependencies) {
  const src = join(root, 'apps', app, 'dist');
  const manifest = JSON.parse(await readFile(join(src, 'manifest.json'), 'utf8'));
  const name = app === 'obsidian' ? manifest.id : 'draft-workbench-extension';
  const folder = join(staging, name);
  await cp(src, folder, { recursive: true });
  await cp(join(root, 'LICENSE'), join(folder, 'LICENSE'));
  await cp(join(root, 'ATTRIBUTION.md'), join(folder, 'ATTRIBUTION.md'));
  const licenses = join(folder, 'licenses');
  await mkdir(licenses, { recursive: true });
  for (const dep of dependencies) {
    await cp(join(root, 'node_modules', dep, 'LICENSE'), join(licenses, `${dep}.txt`));
  }
  if (app === 'obsidian') {
    await cp(join(root, 'apps/obsidian/src/vendor/wechat-converter/LICENSE'), join(licenses, 'wechat-converter.txt'));
  }
  const file = `gaodu-${label}-${manifest.version}.zip`;
  const archive = join(staging, file);
  const zipped = spawnSync('zip', ['-q', '-r', archive, name], { cwd: staging, stdio: 'inherit' });
  if (zipped.error || zipped.status !== 0) throw new Error(`Failed to create ${file}`, { cause: zipped.error });
  await rename(archive, join(out, file)).catch(async (error) => {
    if (error.code !== 'EXDEV') throw error;
    await cp(archive, join(out, file));
  });
  console.log(join(out, file));
}

try {
  await packageApp('obsidian', 'obsidian', ['marked', 'mermaid', 'mathjax-full']);
  await packageApp('extension', 'browser', ['marked', 'mermaid', 'react', 'react-dom']);
} finally {
  await rm(staging, { recursive: true, force: true });
}
