import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_HIGH } from 'mediabunny';

const COLORS = ['#c8c8c8', '#c8c828', '#28c8c8', '#28c828', '#c828c8', '#c82828', '#2828c8'];
let count = 0;

/** Encodes colour bars with a frame counter and a tone, for trying the editor out. */
export async function generateTestMedia(seconds = 6, fps = 30): Promise<File> {
  const n = ++count;
  const canvas = new OffscreenCanvas(1920, 1080);
  const ctx = canvas.getContext('2d')!;
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(), target });
  const video = new CanvasSource(canvas, { codec: 'avc', quality: QUALITY_HIGH });
  const audio = new AudioBufferSource({ codec: 'aac', quality: QUALITY_HIGH });
  output.addVideoTrack(video, { frameRate: fps });
  output.addAudioTrack(audio);
  await output.start();

  const tone = new AudioBuffer({ length: seconds * 48000, numberOfChannels: 2, sampleRate: 48000 });
  for (let ch = 0; ch < 2; ch++) {
    const data = tone.getChannelData(ch);
    for (let i = 0; i < data.length; i++) {
      data[i] = 0.2 * Math.sin((2 * Math.PI * 220 * n * i) / 48000) * (i % 48000 < 24000 ? 1 : 0.3);
    }
  }
  const sound = audio.add(tone).then(() => audio.close());

  for (let i = 0; i < seconds * fps; i++) {
    COLORS.forEach((_, c) => {
      ctx.fillStyle = COLORS[(c + n) % COLORS.length];
      ctx.fillRect((c * 1920) / 7, 0, 1920 / 7 + 1, 1080);
    });
    ctx.fillStyle = '#111';
    ctx.fillRect(560, 390, 800, 300);
    ctx.fillStyle = '#fff';
    ctx.font = '700 180px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${n}: ${i}`, 960, 600);
    ctx.fillRect((i / (seconds * fps)) * 1920, 1000, 20, 80);
    await video.add(i / fps, 1 / fps);
  }
  video.close();
  await sound;
  await output.finalize();
  return new File([target.buffer!], `test-${n}.mp4`, { type: 'video/mp4' });
}
