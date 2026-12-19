// Print-only tone correction: dye-sub prints look much darker than the same
// pixels on a backlit screen, so prints get a gamma lift (PRINT_GAMMA).
jest.unmock('sharp');
jest.unmock('child_process');

const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const printerController = require('../../server/controllers/printerController');

describe('applyPrintTone', () => {
  const px = (...values) => Buffer.from(values);

  it('leaves pixels unchanged at gamma 1.0', () => {
    expect(printerController.applyPrintTone(px(0, 64, 128, 255), 1.0)).toEqual(px(0, 64, 128, 255));
  });

  it('lifts midtones and shadows with gamma > 1, keeping black and white fixed', () => {
    const out = printerController.applyPrintTone(px(0, 64, 128, 255), 2.0);
    expect(out[0]).toBe(0);
    expect(out[1]).toBe(Math.round(255 * Math.pow(64 / 255, 1 / 2))); // 128
    expect(out[2]).toBe(Math.round(255 * Math.pow(128 / 255, 1 / 2))); // 181
    expect(out[3]).toBe(255);
  });

  it('falls back to no change for an invalid gamma', () => {
    expect(printerController.applyPrintTone(px(64), NaN)).toEqual(px(64));
    expect(printerController.applyPrintTone(px(64), 0)).toEqual(px(64));
  });
});

describe('prepareImageForPrint tone correction', () => {
  let dir;
  const originalGamma = printerController.printGamma;

  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printtone-')); });
  afterEach(() => {
    printerController.printGamma = originalGamma;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const meanOf = async (file) => (await sharp(file).stats()).channels[0].mean;

  it('applies PRINT_GAMMA to the file sent to the printer', async () => {
    const src = path.join(dir, 'grey.jpg');
    await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 64, g: 64, b: 64 } } })
      .jpeg({ quality: 100 }).toFile(src);

    printerController.printGamma = 2.0;
    const out = await printerController.prepareImageForPrint(src);

    const { width, height } = await sharp(out).metadata();
    expect([width, height]).toEqual([1800, 1200]);
    expect(await meanOf(out)).toBeGreaterThan(120); // 64 -> ~128
  });

  it('does not change brightness at the default gamma of 1.0', async () => {
    const src = path.join(dir, 'grey.jpg');
    await sharp({ create: { width: 300, height: 200, channels: 3, background: { r: 64, g: 64, b: 64 } } })
      .jpeg({ quality: 100 }).toFile(src);

    printerController.printGamma = 1.0;
    const out = await printerController.prepareImageForPrint(src);

    expect(Math.abs((await meanOf(out)) - 64)).toBeLessThan(3);
  });
});
