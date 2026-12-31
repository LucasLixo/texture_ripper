// A project is a ZIP with project.json and the original bytes of every input image.
import { unzip, zip } from './zip.js';

const FORMAT = 'texture_ripper';
const VERSION = 1;

const extensionOf = (name) => name.match(/\.(\w{1,5})$/)?.[1].toLowerCase() ?? 'bin';

// `originalOf(imageId)` gives the Blob that was loaded. Returns the archive as a Blob.
export async function writeProject(doc, settings, originalOf) {
  const files = [];
  const images = [];
  for (const [index, image] of doc.images.entries()) {
    const file = `images/${index + 1}.${extensionOf(image.name)}`;
    files.push({ name: file, bytes: new Uint8Array(await originalOf(image.id).arrayBuffer()) });
    images.push({ ...image, file });
  }
  const data = { format: FORMAT, version: VERSION, settings, document: { ...doc, images } };
  files.unshift({
    name: 'project.json',
    bytes: new TextEncoder().encode(JSON.stringify(data)),
  });
  return new Blob(zip(files), { type: 'application/zip' });
}

// Returns { document, settings, files } where files maps an image id to a File.
export async function readProject(blob) {
  const entries = await unzip(new Uint8Array(await blob.arrayBuffer()));
  // Zipping the unpacked folder again adds a leading directory.
  const main = [...entries.keys()].find((name) => /(^|\/)project\.json$/.test(name));
  if (!main) throw new Error('errorProject');
  const root = main.slice(0, -'project.json'.length);
  const data = JSON.parse(new TextDecoder().decode(entries.get(main)));
  if (data.format !== FORMAT || !(data.version <= VERSION)) throw new Error('errorProject');
  const files = new Map();
  const images = data.document.images.map(({ file, ...image }) => {
    const bytes = entries.get(root + file);
    if (!bytes) throw new Error('errorProject');
    files.set(image.id, new File([bytes], image.name));
    return image;
  });
  return { document: { ...data.document, images }, settings: data.settings ?? {}, files };
}
