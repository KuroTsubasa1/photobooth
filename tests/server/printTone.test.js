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
  const grey = (...levels) => px(...levels.flatMap(v => [v, v, v]));
  const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const saturation = (r, g, b) => (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b);

  it('leaves pixels unchanged at gamma 1.0', () => {
    expect(printerController.applyPrintTone(grey(0, 64, 128, 255), 1.0)).toEqual(grey(0, 64, 128, 255));
  });

  it('lifts midtones and shadows with gamma > 1, keeping black and white fixed', () => {
    const out = printerController.applyPrintTone(grey(0, 64, 128, 255), 2.0);
    expect(out).toEqual(grey(
      0,
      Math.round(255 * Math.pow(64 / 255, 1 / 2)),  // 128
      Math.round(255 * Math.pow(128 / 255, 1 / 2)), // 181
      255
    ));
  });

  it('keeps colors as saturated as before while brightening', () => {
    const [r, g, b] = printerController.applyPrintTone(px(200, 100, 100), 2.0);
    expect(luma(r, g, b)).toBeGreaterThan(luma(200, 100, 100) + 30);
    expect(saturation(r, g, b)).toBeCloseTo(saturation(200, 100, 100), 1);
  });

  it('does not clip or shift the hue of bright saturated colors', () => {
    const [r, g, b] = printerController.applyPrintTone(px(250, 120, 60), 2.0);
    expect(Math.max(r, g, b)).toBeLessThanOrEqual(255);
    expect(r / g).toBeCloseTo(250 / 120, 1);
    expect(g / b).toBeCloseTo(120 / 60, 1);
  });

  it('falls back to no change for an invalid gamma', () => {
    expect(printerController.applyPrintTone(grey(64), NaN)).toEqual(grey(64));
    expect(printerController.applyPrintTone(grey(64), 0)).toEqual(grey(64));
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
