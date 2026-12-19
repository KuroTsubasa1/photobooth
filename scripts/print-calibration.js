#!/usr/bin/env node
// Builds a print calibration sheet: one photo rendered at several PRINT_GAMMA
// values in a 2x2 grid on a 6x4" postcard. Print it, pick the panel that
// matches the screen, and set PRINT_GAMMA in .env to that value.
//
//   node scripts/print-calibration.js [photo.jpg] [--gammas 1.0,1.4,1.8,2.2] [--print]
const path = require('path');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const sharp = require('sharp');
const printerController = require('../server/controllers/printerController');

const SHEET = { width: 1800, height: 1200 }; // SELPHY postcard at 300 dpi
const GAP = 12;
const CELL = { width: (SHEET.width - GAP) / 2, height: (SHEET.height - GAP) / 2 };
const captureDir = path.join(__dirname, '..', 'captures');

function parseArgs(argv) {
  const opts = { photo: null, gammas: [1.0, 1.4, 1.8, 2.2], print: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--print') opts.print = true;
    else if (argv[i] === '--gammas') opts.gammas = argv[++i].split(',').map(Number);
    else opts.photo = argv[i];
  }
  if (opts.gammas.length !== 4 || opts.gammas.some(g => !(g > 0))) {
    throw new Error('--gammas needs exactly 4 positive numbers, e.g. 1.0,1.4,1.8,2.2');
  }
  return opts;
}

function newestCapture() {
  const photos = fs.readdirSync(captureDir)
    .filter(f => /^photo_\d+\.jpg$/.test(f))
    .map(f => ({ f, t: fs.statSync(path.join(captureDir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  if (!photos.length) throw new Error(`No photo_*.jpg found in ${captureDir}`);
  return path.join(captureDir, photos[0].f);
}

function label(text) {
  const w = 30 + text.length * 25;
  return Buffer.from(
    `<svg width="${w}" height="70" xmlns="http://www.w3.org/2000/svg">
       <rect width="100%" height="100%" rx="10" fill="black" fill-opacity="0.75"/>
       <text x="15" y="49" font-family="Helvetica, Arial, sans-serif" font-size="42"
             font-weight="bold" fill="white">${text}</text>
     </svg>`
  );
}

async function renderPanel(photo, gamma, index) {
  const { data, info } = await sharp(photo)
    .resize(CELL.width, CELL.height, { fit: 'cover', position: 'center' })
    .toColorspace('srgb')
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  printerController.applyPrintTone(data, gamma, info.channels); // same curve the real print path uses

  const current = gamma === printerController.printGamma ? ' (current)' : '';
  return sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
    .composite([{ input: label(`${index + 1} · PRINT_GAMMA=${gamma.toFixed(1)}${current}`), left: 16, top: 16 }])
    .png()
    .toBuffer();
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const photo = opts.photo || newestCapture();
  console.log(`Source photo: ${photo}`);

  const panels = await Promise.all(opts.gammas.map((g, i) => renderPanel(photo, g, i)));
  const positions = [[0, 0], [CELL.width + GAP, 0], [0, CELL.height + GAP], [CELL.width + GAP, CELL.height + GAP]];

  const out = path.join(captureDir, `print_calibration_${Date.now()}.jpg`);
  await sharp({ create: { ...SHEET, channels: 3, background: { r: 255, g: 255, b: 255 } } })
    .composite(panels.map((input, i) => ({ input, left: positions[i][0], top: positions[i][1] })))
    .jpeg({ quality: 95, progressive: false, mozjpeg: false, chromaSubsampling: '4:4:4' })
    .toFile(out);
  console.log(`Calibration sheet: ${out}`);

  if (opts.print) {
    // Sent as-is: the panels already carry their gamma, so no further correction.
    const result = await printerController.sendToPrinter(out);
    console.log(`Sent to ${printerController.printerName}: ${result}`);
  } else {
    console.log('Add --print to send it to the printer.');
  }
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
