// Fails when a tracked (or new, not ignored) file or the built HTML has non-ASCII bytes.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BINARY = /\.(avif|bmp|gif|heic|ico|jpg|png|tif|webp)$/;
const listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' });
const files = listed.split('\n').filter((file) => file && !BINARY.test(file));
files.push('dist/texture_ripper.html');

let bad = 0;
for (const file of files) {
  const bytes = readFileSync(file);
  const at = bytes.findIndex((byte) => byte > 127);
  if (at < 0) continue;
  const line = bytes.subarray(0, at).filter((byte) => byte === 10).length + 1;
  console.error(`${file}:${line}: non-ASCII byte`);
  bad++;
}
if (bad) process.exit(1);
console.log(`${files.length} files are pure ASCII`);
