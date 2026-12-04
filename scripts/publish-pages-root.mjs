import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(repoRoot, 'dist');

await rm(path.join(repoRoot, 'assets'), { recursive: true, force: true });
await rm(path.join(repoRoot, 'licenses'), { recursive: true, force: true });
await cp(path.join(outputDir, 'index.html'), path.join(repoRoot, 'index.html'));
await cp(path.join(outputDir, 'assets'), path.join(repoRoot, 'assets'), { recursive: true });
await mkdir(path.join(repoRoot, 'licenses'), { recursive: true });
await cp(path.join(outputDir, 'licenses'), path.join(repoRoot, 'licenses'), { recursive: true });
await writeFile(path.join(repoRoot, '.nojekyll'), '');
console.log('Copied the production site to the repository root for legacy GitHub Pages.');
