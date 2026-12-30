const SILENCE = [-120, -120];

/** Measures the left and right peaks of a node, in dBFS. */
class Meter {
  private analysers: AnalyserNode[];
  private data = new Float32Array(1024);

  constructor(ctx: AudioContext, source: AudioNode) {
    const splitter = ctx.createChannelSplitter(2);
    source.connect(splitter);
    this.analysers = [0, 1].map((channel) => {
      const analyser = new AnalyserNode(ctx, { fftSize: 1024 });
      splitter.connect(analyser, channel);
      return analyser;
    });
  }

  read(): number[] {
    return this.analysers.map((a) => {
      a.getFloatTimeDomainData(this.data);
      let peak = 0;
      for (const v of this.data) peak = Math.max(peak, Math.abs(v));
      return 20 * Math.log10(peak || 1e-6);
    });
  }
}

/** The preview's audio output: measures levels, then applies monitor muting. */
export class Monitor {
  readonly input: GainNode;
  private output: GainNode;
  private main: Meter;
  private tracks = new Map<string, Meter>();

  constructor(private ctx: AudioContext) {
    this.input = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' });
    this.output = ctx.createGain();
    this.input.connect(this.output).connect(ctx.destination);
    this.main = new Meter(ctx, this.input);
  }

  mute(muted: boolean) {
    this.output.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.01);
  }

  watch(trackId: string, node: AudioNode) {
    if (!this.tracks.has(trackId)) this.tracks.set(trackId, new Meter(this.ctx, node));
  }

  levels(trackId?: string): number[] {
    return trackId ? (this.tracks.get(trackId)?.read() ?? SILENCE) : this.main.read();
  }
}
