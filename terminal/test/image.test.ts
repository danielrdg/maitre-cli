import { test } from 'node:test';
import assert from 'node:assert/strict';
import { imageData, loadImage, MAX_IMAGE } from '../src/image';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([1, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

test('png, jpeg and webp are recognised by their first bytes', () => {
  assert.match(imageData(PNG)!, /^data:image\/png;base64,/);
  assert.match(imageData(JPG)!, /^data:image\/jpeg;base64,/);
  assert.match(imageData(WEBP)!, /^data:image\/webp;base64,/);
});

test('a file named .png that holds text, or is too big, is refused', () => {
  assert.equal(imageData(Buffer.from('<svg onload=alert(1)>')), undefined);
  assert.equal(imageData(Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE)])), undefined);
  const r = loadImage('/x/a.png', () => Buffer.from('not an image'), '/home/u');
  assert.equal(r.data, undefined);
  assert.match(r.warning!, /not a png, jpg or webp/);
});

test('a missing file warns, ~/ is the home, and a good file gives data', () => {
  const missing = loadImage('/x/gone.png', () => { throw new Error('ENOENT'); }, '/home/u');
  assert.match(missing.warning!, /could not be read/);
  let asked = '';
  const ok = loadImage('~/a.png', (p) => ((asked = p.replaceAll('\\', '/')), PNG), '/home/u');
  assert.equal(asked, '/home/u/a.png');
  assert.ok(ok.data);
});
