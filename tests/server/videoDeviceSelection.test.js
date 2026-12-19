// Regression test: AVFoundation device indices are not stable across ffmpeg
// processes (index 1 alternated between "USB Video" and "MacBook Pro Camera"),
// so the HDMI capture card must be opened by name, never by index.

jest.mock('sharp', () => {
  const instance = {
    resize: jest.fn().mockReturnThis(),
    jpeg: jest.fn().mockReturnThis(),
    toFile: jest.fn().mockResolvedValue(),
    toBuffer: jest.fn().mockResolvedValue(Buffer.from('x')),
    metadata: jest.fn().mockResolvedValue({ width: 1920, height: 1080 })
  };
  return jest.fn(() => instance);
});
jest.mock('child_process');

const { spawn, exec } = require('child_process');
const videoStreamManager = require('../../server/controllers/videoStreamManager');

// Real `ffmpeg -f avfoundation -list_devices true -i ""` output (goes to stderr, exit code 1)
const DEVICE_LIST = [
  '[AVFoundation indev @ 0x135704a00] AVFoundation video devices:',
  '[AVFoundation indev @ 0x135704a00] [0] MacBook Pro Camera',
  '[AVFoundation indev @ 0x135704a00] [1] USB Video',
  '[AVFoundation indev @ 0x135704a00] [2] MacBook Pro Desk View Camera',
  '[AVFoundation indev @ 0x135704a00] [3] Capture screen 0',
  '[AVFoundation indev @ 0x135704a00] AVFoundation audio devices:',
  '[AVFoundation indev @ 0x135704a00] [0] Background Music',
  '[AVFoundation indev @ 0x135704a00] [1] MacBook Pro Microphone',
  '[AVFoundation indev @ 0x135704a00] [3] USB Audio'
].join('\n');

const fakeProcess = () => ({
  stdout: { on: jest.fn() },
  stderr: { on: jest.fn() },
  on: jest.fn(),
  kill: jest.fn()
});

const inputArgOf = (call) => {
  const args = call[1];
  return args[args.indexOf('-i') + 1];
};

describe('HDMI capture device selection', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    spawn.mockImplementation(() => fakeProcess());
    exec.mockImplementation((cmd, opts, cb) => {
      if (typeof opts === 'function') cb = opts;
      if (cmd.includes('-list_devices')) {
        cb(new Error('exit 1'), '', DEVICE_LIST);
      } else {
        cb(null, '/opt/homebrew/bin/ffmpeg', '');
      }
    });
    videoStreamManager.isStreaming = false;
    videoStreamManager.currentResolution = undefined;
    delete videoStreamManager.videoDeviceName;
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
  });

  it('opens the live stream by device name, not by index', async () => {
    await videoStreamManager.startStream();

    const ffmpegCall = spawn.mock.calls.find(c => c[0] === 'ffmpeg');
    expect(inputArgOf(ffmpegCall)).toBe('USB Video:none');
  });

  it('captures the photo from the capture card by device name, not by index', async () => {
    await videoStreamManager.startStream();
    spawn.mockClear();

    videoStreamManager.captureFrameFromStream(); // pending until ffmpeg closes; only args matter

    const captureCall = spawn.mock.calls.find(c => c[0] === 'ffmpeg');
    expect(inputArgOf(captureCall)).toBe('USB Video:none');
  });

  it('never falls back to device index 0 (the built-in camera)', () => {
    videoStreamManager.currentResolution = { source: 'hdmi' };

    videoStreamManager.captureFrameFromStream();

    const captureCall = spawn.mock.calls.find(c => c[0] === 'ffmpeg');
    expect(inputArgOf(captureCall)).not.toMatch(/^\d+:/);
  });
});
