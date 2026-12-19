// The Canon's HDMI frame carries black letterbox bars (34 px top and bottom),
// which must not end up on the print.
jest.unmock('sharp');
jest.unmock('child_process');

const fs = require('fs');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const printerController = require('../../server/controllers/printerController');

const W = 1920, H = 1080, BAR = 34;

// A noisy mid-tone "scene" so it never looks like a uniform bar
async function scene(file, { bars = 0, level = 120 } = {}) {
  const px = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    const inBar = y < bars || y >= H - bars;
    for (let x = 0; x < W; x++) {
      const v = inBar ? 0 : Math.max(0, Math.min(255, level + ((x * 7 + y * 13) % 41) - 20));
      px.fill(v, (y * W + x) * 3, (y * W + x) * 3 + 3);
    }
  }
  await sharp(px, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 95 }).toFile(file);
}

describe('black bar removal for printing', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printcrop-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('finds the HDMI letterbox bars', async () => {
    const f = path.join(dir, 'bars.jpg');
    await scene(f, { bars: BAR });
    expect(await printerController.findBlackBorders(f)).toEqual({ left: 0, top: BAR, width: W, height: H - 2 * BAR });
  });

  it('reports no crop for a frame without bars', async () => {
    const f = path.join(dir, 'nobars.jpg');
    await scene(f);
    expect(await printerController.findBlackBorders(f)).toBeNull();
  });

  it('never crops more than 15% per side, even for an all-black frame', async () => {
    const f = path.join(dir, 'black.jpg');
    await sharp({ create: { width: W, height: H, channels: 3, background: '#000' } }).jpeg().toFile(f);
    const box = await printerController.findBlackBorders(f);
    expect(box.top).toBeLessThanOrEqual(Math.floor(H * 0.15));
    expect(box.height).toBeGreaterThanOrEqual(H - 2 * Math.floor(H * 0.15));
  });

  it('prints without black bars at the top and bottom', async () => {
    const f = path.join(dir, 'bars.jpg');
    await scene(f, { bars: BAR });
    printerController.printGamma = 1.0;

    const out = await printerController.prepareImageForPrint(f);

    // Decode fully and average rows by hand (sharp's stats() ignores extract())
    const { data, info } = await sharp(out).greyscale().raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height]).toEqual([1800, 1200]);
    const rowsMean = (from, to) => {
      let sum = 0;
      for (let i = from * info.width; i < to * info.width; i++) sum += data[i];
      return sum / ((to - from) * info.width);
    };
    expect(rowsMean(0, 4)).toBeGreaterThan(60);
    expect(rowsMean(1196, 1200)).toBeGreaterThan(60);
  });
});
