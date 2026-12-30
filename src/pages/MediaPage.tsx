import { useEffect, useState } from 'react';
import { player } from '../engine/player';
import { clipDuration, clipEnd } from '../model/ops';
import type { Asset } from '../model/types';
import { editor, useEditor } from '../state/store';
import { EditRow, MediaPool } from '../ui/Browser';
import { Section } from '../ui/fields';
import { timecode } from '../ui/format';
import { SourceViewer, useActiveAsset } from '../ui/SourceViewer';
import { Facts, type Fact } from './Facts';

const CODECS: Record<string, string> = {
  avc: 'H.264',
  hevc: 'H.265',
  av1: 'AV1',
  vp9: 'VP9',
  vp8: 'VP8',
  aac: 'AAC',
  opus: 'Opus',
  mp3: 'MP3',
  vorbis: 'Vorbis',
  flac: 'FLAC',
};
const codecName = (codec: string | null) => codec && (CODECS[codec] ?? codec.replace(/^pcm-[a-z]+(\d+).*/, 'PCM $1-bit'));

interface TrackFacts {
  container: string;
  video: Fact[];
  audio: Fact[];
}

/** Reads the details that are only stored in the file itself. */
async function readTracks(asset: Asset): Promise<TrackFacts> {
  const { pool } = player;
  const [format, video, audio] = await Promise.all([
    pool.input(asset.id).getFormat(),
    pool.videoTrack(asset.id),
    pool.audioTrack(asset.id),
  ]);
  const facts: TrackFacts = { container: format.name, video: [], audio: [] };
  if (video) {
    const [codec, profile, rotation, stats] = await Promise.all([
      video.getCodec(),
      video.getCodecParameterString(),
      video.getRotation(),
      video.computePacketStats(120),
    ]);
    facts.video = [
      ['Codec', codecName(codec)],
      ['Codec ID', profile],
      ['Frame rate', `${+stats.averagePacketRate.toFixed(2)} fps`],
      ['Rotation', rotation ? `${rotation}°` : ''],
    ];
  }
  if (audio) {
    const [codec, channels, rate] = await Promise.all([
      audio.getCodec(),
      audio.getNumberOfChannels(),
      audio.getSampleRate(),
    ]);
    facts.audio = [
      ['Codec', codecName(codec)],
      ['Channels', { 1: 'Mono', 2: 'Stereo' }[channels] ?? String(channels)],
      ['Sample rate', `${rate / 1000} kHz`],
      ['Playable', asset.hasAudio ? '' : 'No, this browser cannot decode it'],
    ];
  }
  return facts;
}

const divisor = (a: number, b: number): number => (b ? divisor(b, a % b) : a);

function shape({ width, height }: Asset) {
  const by = divisor(width, height);
  const [w, h] = [width / by, height / by];
  return w < 100 && h < 100 ? `${w}:${h}` : `${(width / height).toFixed(2)}:1`;
}

function fileSize(bytes: number) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(2)} GB`;
  return bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1e3)} KB`;
}

function Usage({ asset }: { asset: Asset }) {
  const project = useEditor((s) => s.project);
  const { fps } = project.settings;
  const uses = project.tracks.flatMap((track) =>
    track.clips.filter((c) => c.assetId === asset.id).map((clip) => ({ clip, track })),
  );
  if (!uses.length) return <p className="px-3 text-dim">Not on the timeline</p>;
  return (
    <ul>
      {uses.map(({ clip, track }) => (
        <li key={clip.id}>
          <button
            className="flex h-6 w-full items-center gap-2 px-3 text-left tabular-nums hover:bg-raised hover:text-bright"
            title="Show this clip on the Edit page"
            onClick={() => {
              player.seek(clip.start);
              editor().set({ page: 'edit', selection: [clip.id] });
            }}
          >
            <span className="min-w-0 flex-1 truncate">{track.name}</span>
            <span>{timecode(clip.start, fps)}</span>
            <span className="text-dim">{timecode(clipEnd(clip), fps)}</span>
          </button>
        </li>
      ))}
      <li className="flex h-6 items-center justify-between px-3 text-dim">
        <span>{uses.length === 1 ? '1 clip' : `${uses.length} clips`}</span>
        <span className="tabular-nums">
          {timecode(uses.reduce((t, { clip }) => t + clipDuration(clip), 0), fps)}
        </span>
      </li>
    </ul>
  );
}

function Details({ asset }: { asset: Asset }) {
  const missing = useEditor((s) => s.missing.includes(asset.id));
  const fps = useEditor((s) => s.project.settings.fps);
  const [tracks, setTracks] = useState<TrackFacts>();
  const still = asset.kind === 'image';

  useEffect(() => {
    if (missing || still) return;
    let stale = false;
    readTracks(asset).then(
      (facts) => !stale && setTracks(facts),
      (e) => console.error(`Could not read details of ${asset.name}`, e),
    );
    return () => {
      stale = true;
    };
  }, [asset, missing, still]);

  const extension = /\.([^.]+)$/.exec(asset.name)?.[1].toUpperCase();
  return (
    <>
      <Section title="File">
        <Facts
          rows={[
            ['Name', asset.name],
            ['Kind', { video: 'Video', audio: 'Audio', image: 'Still image' }[asset.kind]],
            ['Container', tracks?.container ?? extension],
            ['Size', fileSize(asset.size)],
            ['Length', !still && timecode(asset.duration, fps)],
            ['Data rate', !still && `${((asset.size * 8) / asset.duration).toFixed(2)} Mbit/s`],
            ['Status', missing && <span className="text-alert">File missing</span>],
          ]}
        />
      </Section>
      {asset.kind !== 'audio' && (
        <Section title={still ? 'Picture' : 'Video'}>
          <Facts
            rows={[
              ['Frame size', `${asset.width}×${asset.height}`],
              ['Shape', shape(asset)],
              ...(tracks?.video ?? []),
            ]}
          />
        </Section>
      )}
      {!!tracks?.audio.length && (
        <Section title="Audio">
          <Facts rows={tracks.audio} />
        </Section>
      )}
      <Section title="Usage">
        <Usage asset={asset} />
      </Section>
    </>
  );
}

export function MediaPage() {
  const asset = useActiveAsset();
  const first = useEditor((s) => s.project.assets[0]?.id);
  useEffect(() => {
    if (!asset && first) editor().set({ activeAsset: first });
  }, [asset, first]);
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)_clamp(250px,21vw,340px)] gap-px bg-line">
      <div className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,56fr)_minmax(0,44fr)] gap-px">
        <SourceViewer />
        <section aria-label="Media pool" className="flex min-h-0 flex-col bg-base">
          <MediaPool />
          <EditRow />
        </section>
      </div>
      <aside aria-label="Metadata" className="flex min-h-0 flex-col bg-panel">
        <h2 className="panel-title">Metadata</h2>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {asset ? <Details key={asset.id} asset={asset} /> : <p className="p-3 text-center text-dim">Nothing selected</p>}
        </div>
      </aside>
    </div>
  );
}
