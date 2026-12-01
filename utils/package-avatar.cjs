/* Package imagegen artwork into registered, full-canvas PNG layers. No art is drawn here. */
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');

const SIZE = 256;
const root = path.resolve(__dirname, '..');
const sourceDir = path.resolve(root, process.argv[2] || 'output/avatar/berk-soft-v2');
const destination = path.resolve(root, process.argv[3] || 'public/avatar/berk-soft');
// Each group is a replacement patch with matching skin; the rest of the canvas is transparent.
const regions = {
  mouth: [{ left: 114, top: 111, width: 42, height: 28 }],
  eyes: [{ left: 102, top: 83, width: 29, height: 15 }, { left: 137, top: 83, width: 28, height: 15 }],
  brows: [{ left: 101, top: 71, width: 29, height: 12 }, { left: 136, top: 71, width: 30, height: 12 }]
};

async function normalized(file) {
  const pixels = await sharp(file).resize(SIZE, SIZE, {
    fit: 'contain', kernel: 'nearest', background: { r: 0, g: 0, b: 0, alpha: 0 }
  }).ensureAlpha().raw().toBuffer();
  // Hard alpha suits pixel-art sprites and avoids cumulative alpha fringes when stacking.
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) pixels.fill(0, i, i + 4);
    else pixels[i + 3] = 255;
  }
  return pixels;
}

function replaceRegions(target, source, group) {
  regions[group].forEach(rect => {
    for (let y = rect.top; y < rect.top + rect.height; y++) {
      const from = (y * SIZE + rect.left) * 4;
      source.copy(target, from, from, from + rect.width * 4);
    }
  });
}

async function png(buffer, file) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await sharp(buffer, { raw: { width: SIZE, height: SIZE, channels: 4 } }).png().toFile(file);
}

async function main() {
  const map = JSON.parse(await fs.readFile(path.join(sourceDir, 'source-map.json'), 'utf8'));
  const sources = Object.fromEntries(map.states.map(state => [state.name, path.resolve(sourceDir, state.path)]));
  let master = await normalized(path.resolve(sourceDir, map.master));
  if (map.registration) {
    const shifted = Buffer.alloc(SIZE * SIZE * 4);
    const { x: dx, y: dy } = map.registration;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const sx = x - dx, sy = y - dy;
        if (sx >= 0 && sx < SIZE && sy >= 0 && sy < SIZE) {
          const source = (sy * SIZE + sx) * 4;
          master.copy(shifted, (y * SIZE + x) * 4, source, source + 4);
        }
      }
    }
    master = shifted;
  }
  if (map.featureReference) {
    const reference = await normalized(path.resolve(sourceDir, map.featureReference));
    Object.keys(regions).forEach(group => replaceRegions(master, reference, group));
    if (Number.isInteger(map.preserveBodyFromRow)) {
      const start = map.preserveBodyFromRow * SIZE * 4;
      reference.copy(master, start, start);
    }
  }
  const blank = await normalized(sources.base);
  const base = Buffer.from(master);
  Object.keys(regions).forEach(group => replaceRegions(base, blank, group));
  await png(master, path.join(destination, 'master.png'));
  await png(base, path.join(destination, 'base.png'));
  const states = {
    mouth: { rest: null, small: 'mouth-small', wide: 'mouth-wide', ou: 'mouth-ou', ei: 'mouth-ei', mbp: 'mouth-mbp', fv: 'mouth-fv' },
    eyes: { open: null, half: 'eyes-half', closed: 'eyes-closed' },
    brows: { neutral: null, raised: 'brows-raised' }
  };
  const layers = {};
  const previews = [];
  const checks = [];
  for (const [group, values] of Object.entries(states)) {
    layers[group] = {};
    for (const [state, source] of Object.entries(values)) {
      if (source && !sources[source]) throw new Error(`Missing artwork: ${source}`);
      const statePixels = source ? await normalized(sources[source]) : master;
      const overlay = Buffer.alloc(SIZE * SIZE * 4);
      replaceRegions(overlay, statePixels, group);
      const relative = `${group}/${state}.png`;
      await png(overlay, path.join(destination, relative));
      layers[group][state] = relative;
      const composed = Buffer.from(master);
      replaceRegions(composed, statePixels, group);
      let changedOutside = 0;
      for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
          const inside = regions[group].some(rect => x >= rect.left && x < rect.left + rect.width && y >= rect.top && y < rect.top + rect.height);
          const i = (y * SIZE + x) * 4;
          if (!inside && !composed.subarray(i, i + 4).equals(master.subarray(i, i + 4))) changedOutside++;
        }
      }
      if (changedOutside) throw new Error('Unrelated pixels changed');
      checks.push({ group, state, changedOutside, width: SIZE, height: SIZE });
      previews.push({ name: `${group}/${state}`, pixels: composed });
    }
  }
  const reconstruction = Buffer.from(base);
  Object.keys(regions).forEach(group => replaceRegions(reconstruction, master, group));
  if (!reconstruction.equals(master)) throw new Error('Rest pose does not reproduce master');
  const manifest = {
    version: 1, size: SIZE, poster: 'master.png', base: 'base.png', layers,
    regions, description: 'Berk soft pixel avatar. Full-canvas registered replacement patches; speech motion is approximate.'
  };
  await fs.writeFile(path.join(destination, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  await sharp(path.join(destination, 'master.png')).resize(112, 112, { kernel: 'nearest' }).png().toFile(path.join(root, 'public/avatar/launcher.png'));
  const cols = 4, rows = Math.ceil(previews.length / cols);
  const overlays = await Promise.all(previews.map(async (preview, i) => ({
    input: await sharp(preview.pixels, { raw: { width: SIZE, height: SIZE, channels: 4 } }).png().toBuffer(),
    left: (i % cols) * SIZE, top: Math.floor(i / cols) * SIZE
  })));
  await sharp({ create: { width: cols * SIZE, height: rows * SIZE, channels: 4, background: '#15101e' } }).composite(overlays).png().toFile(path.join(sourceDir, 'contact-sheet.png'));
  await fs.writeFile(path.join(sourceDir, 'validation.json'), `${JSON.stringify({ restPoseExact: true, frames: checks, previewOrder: previews.map(x => x.name) }, null, 2)}\n`);
  console.log(`Packaged ${checks.length} registered layers; rest pose matches master exactly.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
