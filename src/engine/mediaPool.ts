import {
  ALL_FORMATS,
  AudioBufferSink,
  BlobSource,
  Input,
  VideoSampleSink,
  type InputAudioTrack,
  type InputVideoTrack,
} from 'mediabunny';

/** Opens media files on demand. Used on the main thread and in the export worker. */
export class MediaPool {
  private files = new Map<string, File>();
  private inputs = new Map<string, Input>();
  private bitmaps = new Map<string, Promise<ImageBitmap>>();

  add(assetId: string, file: File) {
    this.remove(assetId);
    this.files.set(assetId, file);
  }

  remove(assetId: string) {
    this.files.delete(assetId);
    this.inputs.get(assetId)?.dispose();
    this.inputs.delete(assetId);
    void this.bitmaps.get(assetId)?.then((b) => b.close(), () => {});
    this.bitmaps.delete(assetId);
  }

  has = (assetId: string) => this.files.has(assetId);
  file = (assetId: string) => this.files.get(assetId);

  input(assetId: string): Input {
    let input = this.inputs.get(assetId);
    if (!input) {
      const file = this.files.get(assetId);
      if (!file) throw new Error('Media file is missing');
      input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
      this.inputs.set(assetId, input);
    }
    return input;
  }

  videoTrack = (assetId: string): Promise<InputVideoTrack | null> =>
    this.input(assetId).getPrimaryVideoTrack();

  audioTrack = (assetId: string): Promise<InputAudioTrack | null> =>
    this.input(assetId).getPrimaryAudioTrack();

  async videoSink(assetId: string): Promise<VideoSampleSink> {
    const track = await this.videoTrack(assetId);
    if (!track) throw new Error('No video track');
    return new VideoSampleSink(track);
  }

  async audioSink(assetId: string): Promise<AudioBufferSink> {
    const track = await this.audioTrack(assetId);
    if (!track) throw new Error('No audio track');
    return new AudioBufferSink(track);
  }

  bitmap(assetId: string): Promise<ImageBitmap> {
    let bitmap = this.bitmaps.get(assetId);
    if (!bitmap) {
      const file = this.files.get(assetId);
      if (!file) return Promise.reject(new Error('Media file is missing'));
      bitmap = createImageBitmap(file);
      this.bitmaps.set(assetId, bitmap);
    }
    return bitmap;
  }
}
