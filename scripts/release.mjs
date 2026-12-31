// Collects the files of a release into dist/release: the app, NOTICES.txt (what changed
// since the previous release, then the licenses) and the checksums. Run after a build.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const OUT = 'dist/release';
const APP = 'texture_ripper.html';

const read = (path) => readFile(path, 'utf8');
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const version = async (name) => JSON.parse(await read(`node_modules/${name}/package.json`)).version;

// Components that end up inside the HTML file.
const COMPONENTS = [
  {
    name: 'libheif-js',
    license: 'LGPL-3.0 (includes libheif and libde265)',
    source: [
      'https://github.com/catdad-experiments/libheif-js',
      'https://github.com/strukturag/libheif',
      'https://github.com/strukturag/libde265',
    ],
    files: ['node_modules/libheif-js/libheif-wasm/LICENSE'],
  },
  {
    name: 'utif2',
    license: 'MIT',
    source: ['https://github.com/photopea/UTIF.js'],
    files: ['node_modules/utif2/LICENSE'],
  },
  {
    name: 'pako',
    license: 'MIT and Zlib',
    source: ['https://github.com/nodeca/pako'],
    files: ['node_modules/pako/LICENSE'],
  },
  {
    name: '@material-design-icons/svg',
    license: 'Apache-2.0',
    source: ['https://github.com/google/material-design-icons'],
    files: ['node_modules/@material-design-icons/svg/LICENSE'],
  },
];

const ZLIB = `The zlib port inside pako:
(C) 1995-2013 Jean-loup Gailly and Mark Adler
(C) 2014-2017 Vitaly Puzrin and Andrey Tupitsin

This software is provided 'as-is', without any express or implied warranty. In no event
will the authors be held liable for any damages arising from the use of this software.
Permission is granted to anyone to use this software for any purpose, including commercial
applications, and to alter it and redistribute it freely, subject to these restrictions:
1. The origin of this software must not be misrepresented.
2. Altered source versions must be plainly marked as such.
3. This notice may not be removed or altered from any source distribution.
`;

async function notices() {
  const line = '='.repeat(88);
  const parts = [
    `Texture Ripper - changes in this release (diff of CHANGELOG.md)\n${line}\n${changes()}`,
    `${line}\nLicense\n${line}\n\n${await read('LICENSE')}`,
    'The HTML file includes the third party components below. Their sources are available\n' +
      'at the addresses listed, and the app can be rebuilt with other versions of them from\n' +
      'its own source (mise run build).\n',
  ];
  for (const { name, license, source, files } of COMPONENTS) {
    const texts = await Promise.all(files.map(read));
    parts.push(
      `${line}\n${name} ${await version(name)} - ${license}\n${source.join('\n')}\n${line}\n\n` +
        texts.join('\n'),
    );
    if (name === 'pako') parts.push(ZLIB);
  }
  // Keep the file pure ASCII, like everything else in the project.
  return parts
    .join('\n')
    .replaceAll('\u00a9', '(C)')
    .replace(/\P{ASCII}/gu, '?');
}

// The changelog lines added since the previous release tag, or since the first commit.
function changes() {
  const tags = git('tag', '--merged', 'HEAD', '--sort=-creatordate').split('\n').filter(Boolean);
  const head = git('tag', '--points-at', 'HEAD').split('\n').filter(Boolean);
  const base =
    tags.find((tag) => !head.includes(tag)) ?? git('rev-list', '--max-parents=0', 'HEAD').trim();
  return git('diff', base, 'HEAD', '--', 'CHANGELOG.md');
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
await copyFile(`dist/${APP}`, `${OUT}/${APP}`);
await writeFile(`${OUT}/NOTICES.txt`, await notices());

const sums = [];
for (const file of [APP, 'NOTICES.txt']) {
  const hash = createHash('sha256').update(await readFile(`${OUT}/${file}`));
  sums.push(`${hash.digest('hex')}  ${file}`);
}
await writeFile(`${OUT}/SHA256SUMS.txt`, `${sums.join('\n')}\n`);
console.log(`${OUT}:\n${sums.join('\n')}`);
