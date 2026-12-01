const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const sharp = require('sharp');

const config = require('../public/avatar/config.json');
const folder = path.resolve(__dirname, '../public/avatar', path.dirname(config.manifest));

test('shipped avatar layers are real 256px transparent PNGs and rest pose reconstructs the shipped master', async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(folder, 'manifest.json'), 'utf8'));
  const assets = [manifest.poster, manifest.base, ...Object.values(manifest.layers).flatMap(Object.values)];
  assert.equal(assets.length, 14);
  for (const asset of assets) {
    const image = sharp(path.join(folder, asset));
    const metadata = await image.metadata();
    assert.equal(metadata.width, 256, asset);
    assert.equal(metadata.height, 256, asset);
    assert.equal(metadata.hasAlpha, true, asset);
    const { data } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let transparent = 0, visible = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] === 0) transparent++;
      if (data[i] > 0) visible++;
    }
    assert.ok(transparent > 0 && visible > 0, asset);
  }
  const defaults = [manifest.layers.mouth.rest, manifest.layers.eyes.open, manifest.layers.brows.neutral];
  const actual = await sharp(path.join(folder, manifest.base)).composite(defaults.map(file => ({ input: path.join(folder, file) }))).ensureAlpha().raw().toBuffer();
  const expected = await sharp(path.join(folder, manifest.poster)).ensureAlpha().raw().toBuffer();
  assert.deepEqual(actual, expected);
});

test('every exported overlay stays within its declared feature region', async () => {
  const manifest = JSON.parse(await fs.readFile(path.join(folder, 'manifest.json'), 'utf8'));
  for (const [group, states] of Object.entries(manifest.layers)) {
    for (const file of Object.values(states)) {
      const data = await sharp(path.join(folder, file)).ensureAlpha().raw().toBuffer();
      for (let y = 0; y < 256; y++) {
        for (let x = 0; x < 256; x++) {
          const inside = manifest.regions[group].some(r => x >= r.left && x < r.left + r.width && y >= r.top && y < r.top + r.height);
          if (!inside) assert.equal(data[(y * 256 + x) * 4 + 3], 0, `${file} at ${x},${y}`);
        }
      }
    }
  }
});
