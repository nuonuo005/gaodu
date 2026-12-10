import { copyFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'apps', 'obsidian', 'dist');

await copyFile(join(dist, 'main.js'), join(root, 'main.js'));
await copyFile(join(dist, 'styles.css'), join(root, 'styles.css'));
console.log('✓ Copied apps/obsidian/dist/{main.js,styles.css} → repo root');
