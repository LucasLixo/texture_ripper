// Bundles src/ into a single standalone HTML file.
import { readFileSync, watch } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as esbuild from 'esbuild';

const OUTPUT = 'dist/texture_ripper.html';
const ICON = 'node_modules/@material-design-icons/svg/filled/texture.svg';

const version = (name) =>
  JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf8')).version;

const notices = () => `<!--
Texture Ripper, MIT License, Copyright (c) 2026 Paulo Lucas Alves Franca
Third party components:
libheif-js ${version('libheif-js')} (LGPL-3.0) https://github.com/catdad-experiments/libheif-js
utif2 ${version('utif2')} (MIT) https://github.com/photopea/UTIF.js
pako ${version('pako')} (MIT and Zlib) https://github.com/nodeca/pako
Material Design Icons (Apache-2.0) https://github.com/google/material-design-icons
-->
`;

async function build() {
  const bundle = await esbuild.build({
    entryPoints: ['src/main.js'],
    bundle: true,
    write: false,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2024',
    charset: 'ascii',
    legalComments: 'none',
    loader: { '.svg': 'text' },
    logLevel: 'warning',
  });
  const style = await esbuild.transform(await readFile('src/styles.css', 'utf8'), {
    loader: 'css',
    minify: true,
    charset: 'ascii',
  });
  const icon = (await readFile(ICON, 'utf8')).replace('<svg ', '<svg fill="#1a73e8" ');
  const favicon = `data:image/svg+xml,${encodeURIComponent(icon)}`;
  // A literal closing tag inside the bundle would end the inline script early.
  const script = bundle.outputFiles[0].text.replaceAll('</script', '<\\/script');
  const template = await readFile('src/index.html', 'utf8');
  // Function replacers keep "$" sequences of the inserted text untouched.
  const html = template
    .replace('__FAVICON__', () => favicon)
    .replace('__STYLE__', () => style.code)
    .replace('<body>', () => `<body>\n${notices()}`)
    .replace('__SCRIPT__', () => script);
  await mkdir('dist', { recursive: true });
  await writeFile(OUTPUT, html);
  console.log(`${OUTPUT}: ${(html.length / 1024).toFixed(0)} KiB`);
}

await build();

if (process.argv.includes('--watch')) {
  let timer = 0;
  watch('src', { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => build().catch((error) => console.error(error.message)), 100);
  });
}
