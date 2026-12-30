/** The preview's audio output: measures levels, then applies monitor muting. */
export class Monitor {
  readonly input: GainNode;
  private output: GainNode;
  private analysers: AnalyserNode[];
  private data = new Float32Array(1024);

  constructor(private ctx: AudioContext) {
    this.input = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' });
    this.output = ctx.createGain();
    this.input.connect(this.output).connect(ctx.destination);
    const splitter = ctx.createChannelSplitter(2);
    this.input.connect(splitter);
    this.analysers = [0, 1].map((channel) => {
      const analyser = new AnalyserNode(ctx, { fftSize: 1024 });
      splitter.connect(analyser, channel);
      return analyser;
    });
  }

  mute(muted: boolean) {
    this.output.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.01);
  }

  /** Current left and right peaks in dBFS. */
  levels(): number[] {
    return this.analysers.map((a) => {
      a.getFloatTimeDomainData(this.data);
      let peak = 0;
      for (const v of this.data) peak = Math.max(peak, Math.abs(v));
      return 20 * Math.log10(peak || 1e-6);
    });
  }
}
