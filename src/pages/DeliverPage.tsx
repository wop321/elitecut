import { ENGINE } from '../ai/engine';
import { canEncodeAudio, canEncodeVideo } from 'mediabunny';
import { useEffect, useState } from 'react';
import { exportSize } from '../engine/export/exportProject';
import type { ExportQuality, VideoFormat } from '../engine/export/protocol';
import { projectDuration } from '../model/ops';
import { addJob, removeJob, runQueue, stopQueue, useQueue, type Job } from '../state/renderQueue';
import { useEditor } from '../state/store';
import { ClipStrip } from '../ui/ClipStrip';
import { Split, Tool } from '../ui/controls';
import { clock, timecode } from '../ui/format';
import { Row } from '../ui/fields';
import { Icon } from '../ui/Icon';
import { Preview } from '../ui/Preview';
import { Timeline } from '../ui/Timeline';
import { useTarget } from '../ui/useTarget';
import { Facts } from './Facts';

/** Bits per pixel, as in the exporter, to guess the size of a file. */
const DENSITY: Record<ExportQuality, number> = { low: 0.07, medium: 0.12, high: 0.2 };
const TABS = ['Video', 'Audio', 'File'] as const;

const FORMATS: [VideoFormat, name: string, container: string][] = [
  ['avc', 'H.264', 'MP4'],
  ['hevc', 'H.265', 'MP4'],
  ['av1', 'AV1', 'MP4'],
  ['vp9', 'VP9', 'WebM'],
];

function RenderSettings() {
  const project = useEditor((s) => s.project);
  const missing = useEditor((s) => s.missing);
  const [format, setFormat] = useState<VideoFormat>('avc');
  const [supported, setSupported] = useState<VideoFormat[]>(['avc']);
  const [aac, setAac] = useState(true);
  const [resolution, setResolution] = useState(1080);
  const [quality, setQuality] = useState<ExportQuality>('high');
  const [audio, setAudio] = useState(true);
  const [smart, setSmart] = useState(true);
  const [native, setNative] = useState(true);
  const [marked, setMarked] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>('Video');

  const { fps, sampleRate } = project.settings;
  const size = exportSize(project, resolution);
  useEffect(() => {
    let stale = false;
    void Promise.all(FORMATS.map(([f]) => canEncodeVideo(f, exportSize(project, resolution)))).then((ok) => {
      if (stale) return;
      const list = FORMATS.map(([f]) => f).filter((_, i) => ok[i]);
      setSupported(list);
      setFormat((f) => (list.includes(f) ? f : (list[0] ?? 'avc')));
    });
    return () => {
      stale = true;
    };
  }, [project.settings, resolution]);
  useEffect(() => {
    void canEncodeAudio('aac', { numberOfChannels: 2, sampleRate }).then(setAac);
  }, [sampleRate]);

  const duration = projectDuration(project);
  const hasRange = project.markIn !== undefined || project.markOut !== undefined;
  const range =
    marked && hasRange
      ? { start: project.markIn ?? 0, end: Math.min(duration, project.markOut ?? duration) }
      : { start: 0, end: duration };
  const length = Math.max(0, range.end - range.start);
  const blocked = project.tracks.some((t) => t.clips.some((c) => c.assetId && missing.includes(c.assetId)));
  const base = (name ?? project.name ?? 'New Project').replace(/[\\/:*?"<>|]/g, '-').trim() || 'Untitled';
  const [, codec, container] = FORMATS.find(([f]) => f === format)!;
  const extension = container.toLowerCase();

  const add = () =>
    addJob({
      filename: `${base}.${extension}`,
      summary: `${codec}, ${size.width}×${size.height}, ${fps} fps, ${clock(length / 1e6)}`,
      project,
      settings: { resolution, range, format, quality, audio, smart, native },
    });

  const megabytes = ((size.width * size.height * fps * DENSITY[quality] + (audio ? 192_000 : 0)) * (length / 1e6)) / 8e6;
  const radio = (label: string, on: boolean, value: boolean, disabled = false) => (
    <label className={`flex items-center gap-2 ${disabled ? 'opacity-40' : ''}`} title={disabled ? 'Set an in and an out point first' : undefined}>
      <input type="radio" name="range" className="accent-[#dcdce0]" checked={on} disabled={disabled} onChange={() => setMarked(value)} />
      {label}
    </label>
  );
  const check = 'ml-[31%] flex min-h-6 min-w-0 items-center gap-2 pl-4.5';
  const box = 'grid gap-1 border-t border-line py-3';

  return (
    <section aria-label="Render settings" className="flex min-h-0 min-w-0 flex-col bg-panel">
      <h2 className="panel-title">Render Settings - Custom Export</h2>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="py-3.5">
          <Row label="File Name" end={<span className="w-10 text-dim">.{extension}</span>}>
            <input aria-label="File name" className="field" value={name ?? project.name ?? 'New Project'} onChange={(e) => setName(e.target.value)} />
          </Row>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 border-t border-line px-3 py-4">
          Render
          {radio('Entire timeline', !(marked && hasRange), false)}
          {radio('In to out', marked && hasRange, true, !hasRange)}
        </div>
        <div role="tablist" aria-label="Render settings" className="mx-14 mb-3 grid grid-cols-3 divide-x divide-black border border-black border-t-line bg-raised/40">
          {TABS.map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`h-5.5 ${tab === t ? 'bg-chrome text-bright' : 'hover:text-bright'}`}>
              {t}
            </button>
          ))}
        </div>
        {tab === 'Video' && (
          <>
            <div className={box}>
              <Row label="Format">
                <select
                  aria-label="Format"
                  className="field"
                  value={container}
                  onChange={(e) => setFormat(FORMATS.find(([f, , c]) => c === e.target.value && supported.includes(f))![0])}
                >
                  {['MP4', 'WebM'].map((c) => (
                    <option key={c} disabled={!FORMATS.some(([f, , of]) => of === c && supported.includes(f))}>{c}</option>
                  ))}
                </select>
              </Row>
              <Row label="Codec">
                <select aria-label="Codec" className="field" value={format} onChange={(e) => setFormat(e.target.value as VideoFormat)}>
                  {FORMATS.map(([value, label, c]) => (
                    <option key={value} value={value} disabled={!supported.includes(value)}>
                      {label}{c !== container ? ` (${c})` : ''}{supported.includes(value) ? '' : ', not supported here'}
                    </option>
                  ))}
                </select>
              </Row>
              {ENGINE && (format === 'avc' || format === 'hevc') && (
                <label className={check} title="Faster. Turn this off if a file does not look right.">
                  <input type="checkbox" checked={native} onChange={(e) => setNative(e.target.checked)} />
                  <span className="truncate">Use the Rust engine</span>
                </label>
              )}
              {format === 'avc' && (
                <label className={check} title="Faster, with no quality loss. Works for H.264 clips that match the frame size and rate.">
                  <input type="checkbox" checked={smart} onChange={(e) => setSmart(e.target.checked)} />
                  <span className="truncate">Copy without encoding</span>
                </label>
              )}
            </div>
            <div className={box}>
              <Row label="Resolution">
                <select aria-label="Resolution" className="field" value={resolution} onChange={(e) => setResolution(+e.target.value)}>
                  {[720, 1080, 1440, 2160].map((r) => {
                    const { width, height } = exportSize(project, r);
                    return <option key={r} value={r}>{width}×{height}{r === 2160 ? ' (4K)' : ''}</option>;
                  })}
                </select>
              </Row>
              <Facts rows={[['Frame rate', `${fps} frames per second`]]} />
            </div>
            <div className={box}>
              <Row label="Quality">
                <select aria-label="Quality" className="field" value={quality} onChange={(e) => setQuality(e.target.value as ExportQuality)}>
                  <option value="low">Low, small file</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </select>
              </Row>
            </div>
          </>
        )}
        {tab === 'Audio' && (
          <>
            <label className="flex h-9 items-center gap-2.5 px-3">
              <input type="checkbox" checked={audio} onChange={() => setAudio(!audio)} />
              Export Audio
            </label>
            <div className={`${box} ${audio ? '' : 'opacity-45'}`}>
              <Facts
                rows={[
                  ['Codec', format !== 'vp9' && aac ? 'AAC' : 'Opus'],
                  ['Channels', 'Stereo'],
                  ['Sample rate', `${sampleRate / 1000} kHz`],
                ]}
              />
            </div>
          </>
        )}
        {tab === 'File' && (
          <div className={box}>
            <Facts
              rows={[
                ['Name', `${base}.${extension}`],
                ['Start', timecode(range.start, fps)],
                ['End', timecode(range.end, fps)],
                ['Length', timecode(length, fps)],
              ]}
            />
          </div>
        )}
      </div>
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-base px-5 py-2">
        {blocked && <p className="w-full text-[11px] text-alert">Some clips use missing files. Import those files again first.</p>}
        <span className="whitespace-nowrap">Estimated File Size <span className="pl-1.5 text-bright tabular-nums">{megabytes.toFixed(1)} MB</span></span>
        <button className="btn btn-primary" disabled={blocked || !length} onClick={add}>Add to Render Queue</button>
      </div>
    </section>
  );
}

const STATES = { waiting: 'Waiting', rendering: 'Rendering', done: 'Done', failed: 'Failed' };

const seconds = (job: Job) => (job.settings.range!.end - job.settings.range!.start) / 1e6;

/** Time left at the average speed so far, once there is enough to go on. */
const remaining = ({ progress, elapsed }: Job) =>
  progress > 0.02 && elapsed > 0.5 ? (elapsed * (1 - progress)) / progress : null;

function Bar({ value, label }: { value: number; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      className="h-0.5 bg-well"
    >
      <div className="h-full bg-mark" style={{ width: `${value * 100}%` }} />
    </div>
  );
}

function JobBlock({ job, number }: { job: Job; number: number }) {
  const left = remaining(job);
  const active = job.status === 'rendering';
  return (
    <li className={`grid grid-cols-[26px_minmax(0,1fr)] border-b border-line ${active ? 'bg-raised' : ''}`}>
      <span className="pt-2 text-center text-dim tabular-nums">{number}</span>
      <div className="grid min-w-0 gap-0.5 pt-1 pr-1.5 pb-2">
        <div className="flex h-6 items-center">
          <span className="min-w-0 flex-1 truncate text-bright" title={job.filename}>{job.filename}</span>
          {job.url && (
            <a className="tool h-6" title="Download" aria-label={`Download ${job.filename}`} href={job.url} download={job.filename}>
              <Icon name="export" size={16} />
            </a>
          )}
          <Tool icon="close" size={14} label={`Remove ${job.filename}`} disabled={active} onClick={() => removeJob(job.id)} />
        </div>
        <span className="truncate text-[11px] tabular-nums" title={job.summary}>{job.summary}</span>
        <div className="flex justify-between gap-2 text-[11px] tabular-nums">
          <span className={`min-w-0 [overflow-wrap:anywhere] ${job.status === 'failed' ? 'text-alert' : active ? 'text-bright' : ''}`}>
            {STATES[job.status]}
            {active && ` ${Math.floor(job.progress * 100)}%`}
            {job.status === 'failed' && `: ${job.detail}`}
            {job.status === 'done' && ` in ${clock(Math.max(1, job.elapsed))}`}
          </span>
          {active && left !== null && <span>{clock(left)} left</span>}
        </div>
        {job.status === 'done' && <span className="truncate text-[11px] text-dim tabular-nums">{job.detail}</span>}
        {active && (
          <div className="pt-1 pr-1.5">
            <Bar value={job.progress} label={`${job.filename} progress`} />
          </div>
        )}
      </div>
    </li>
  );
}

function RenderQueue() {
  const { jobs, running } = useQueue();
  const waiting = jobs.filter((j) => j.status === 'waiting').length;
  const active = jobs.findIndex((j) => j.status === 'rendering');
  // Longer jobs count for more. Failed ones have nothing left to do.
  const counted = jobs.filter((j) => j.status !== 'failed');
  const total = counted.reduce((n, j) => n + seconds(j), 0);
  const done = counted.reduce((n, j) => n + seconds(j) * j.progress, 0);
  const progress = total ? done / total : 0;
  return (
    <section aria-label="Render queue" className="relative flex min-h-0 min-w-0 flex-col bg-panel">
      <h2 className="panel-title">
        <span className="flex-1">Render Queue</span>
        {jobs.length > 0 && <span className="text-[11px] text-ink">{jobs.length === 1 ? '1 job' : `${jobs.length} jobs`}</span>}
      </h2>
      <ol className="min-h-0 flex-1 overflow-y-auto">
        {jobs.map((j, i) => (
          <JobBlock key={j.id} job={j} number={i + 1} />
        ))}
      </ol>
      {!jobs.length && <p className="nothing absolute inset-0">No jobs in queue</p>}
      <div className="grid min-h-12 shrink-0 content-center gap-2 border-t border-line px-4 py-2">
        {jobs.length > 0 && (
          <div className="grid gap-1.5">
            <div className="flex justify-between text-[11px] tabular-nums">
              <span>{active >= 0 ? `Job ${active + 1} of ${jobs.length}` : waiting ? `${waiting} waiting` : 'Nothing waiting'}</span>
              <span>{Math.floor(progress * 100)}%</span>
            </div>
            <Bar value={progress} label="Queue progress" />
          </div>
        )}
        {running ? (
          <button className="btn z-1 justify-self-end" onClick={stopQueue}>Stop</button>
        ) : (
          <button className="btn btn-primary z-1 justify-self-end" disabled={!waiting} onClick={() => void runQueue()}>Render All</button>
        )}
      </div>
    </section>
  );
}

export function DeliverPage() {
  const clip = useTarget();
  const hidden = useEditor((s) => s.hidden);
  const settings = !hidden.includes('deliver.settings');
  const queue = !hidden.includes('deliver.queue');
  return (
    <div className="grid h-full min-h-0 grid-rows-[minmax(0,1fr)] gap-px bg-line" style={{ gridTemplateColumns: `${settings ? 'minmax(300px,29.2%) ' : ''}minmax(0,1fr)` }}>
      {/* Hidden rather than removed, so the choices are kept. */}
      <div className={settings ? 'grid min-h-0' : 'hidden'}><RenderSettings /></div>
      <Split name="deliver" start={50}>
        <div className="grid min-h-0 grid-rows-[minmax(0,1fr)] gap-px bg-line" style={{ gridTemplateColumns: `minmax(0,1fr)${queue ? ' minmax(220px,34%)' : ''}` }}>
          <Preview kind="deliver" />
          {queue && <RenderQueue />}
        </div>
        <div className="flex min-h-0 min-w-0 flex-col">
          {!hidden.includes('deliver.clips') && <ClipStrip current={clip} />}
          <div className="min-h-0 flex-1 border-t border-line"><Timeline mode="free" small /></div>
        </div>
      </Split>
    </div>
  );
}
