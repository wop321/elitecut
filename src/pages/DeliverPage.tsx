import { canEncodeVideo } from 'mediabunny';
import { useEffect, useState } from 'react';
import { exportSize } from '../engine/export/exportProject';
import type { ExportQuality, VideoFormat } from '../engine/export/protocol';
import { projectDuration } from '../model/ops';
import { addJob, removeJob, runQueue, stopQueue, useQueue, type Job } from '../state/renderQueue';
import { useEditor } from '../state/store';
import { Tool } from '../ui/controls';
import { clock } from '../ui/format';
import { Row, Section } from '../ui/Inspector';
import { Preview } from '../ui/Preview';
import { Timeline } from '../ui/Timeline';

const FORMATS: [VideoFormat, string][] = [
  ['avc', 'H.264 (MP4)'],
  ['hevc', 'H.265 (MP4)'],
  ['av1', 'AV1 (MP4)'],
  ['vp9', 'VP9 (WebM)'],
];

function RenderSettings() {
  const project = useEditor((s) => s.project);
  const missing = useEditor((s) => s.missing);
  const [format, setFormat] = useState<VideoFormat>('avc');
  const [supported, setSupported] = useState<VideoFormat[]>(['avc']);
  const [resolution, setResolution] = useState(1080);
  const [quality, setQuality] = useState<ExportQuality>('high');
  const [audio, setAudio] = useState(true);
  const [smart, setSmart] = useState(true);
  const [marked, setMarked] = useState(false);
  const [name, setName] = useState<string | null>(null);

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

  const duration = projectDuration(project);
  const hasRange = project.markIn !== undefined || project.markOut !== undefined;
  const range =
    marked && hasRange
      ? { start: project.markIn ?? 0, end: Math.min(duration, project.markOut ?? duration) }
      : { start: 0, end: duration };
  const blocked = project.tracks.some((t) => t.clips.some((c) => c.assetId && missing.includes(c.assetId)));
  const base = (name ?? project.name ?? 'New Project').replace(/[\\/:*?"<>|]/g, '-').trim() || 'Untitled';

  const add = () =>
    addJob({
      filename: `${base}.${format === 'vp9' ? 'webm' : 'mp4'}`,
      summary: `${size.width}×${size.height}, ${FORMATS.find(([f]) => f === format)![1]}, ${clock((range.end - range.start) / 1e6)}`,
      project,
      settings: { resolution, range, format, quality, audio, smart },
    });

  return (
    <section aria-label="Render settings" className="min-h-0 overflow-y-auto bg-panel">
      <Section title="Render settings">
        <Row label="File name">
          <input className="field" value={name ?? project.name ?? 'New Project'} onChange={(e) => setName(e.target.value)} />
        </Row>
        <Row label="Format">
          <select className="field" value={format} onChange={(e) => setFormat(e.target.value as VideoFormat)}>
            {FORMATS.map(([value, label]) => (
              <option key={value} value={value} disabled={!supported.includes(value)}>
                {label}{supported.includes(value) ? '' : ' - not available here'}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Size">
          <select className="field" value={resolution} onChange={(e) => setResolution(+e.target.value)}>
            <option value={720}>720p</option>
            <option value={1080}>1080p</option>
            <option value={1440}>1440p</option>
            <option value={2160}>4K</option>
          </select>
        </Row>
        <Row label="Quality">
          <select className="field" value={quality} onChange={(e) => setQuality(e.target.value as ExportQuality)}>
            <option value="low">Small file</option>
            <option value="medium">Balanced</option>
            <option value="high">High</option>
          </select>
        </Row>
        <Row label="Range">
          <select className="field" value={marked && hasRange ? 'marked' : 'all'} onChange={(e) => setMarked(e.target.value === 'marked')}>
            <option value="all">Entire timeline</option>
            <option value="marked" disabled={!hasRange}>In to out{hasRange ? '' : ' - set I and O first'}</option>
          </select>
        </Row>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={audio} onChange={(e) => setAudio(e.target.checked)} />
          Include sound
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={smart && format === 'avc'} disabled={format !== 'avc'} onChange={(e) => setSmart(e.target.checked)} />
          <span>
            Copy unedited footage
            <span className="block text-xs text-dim">Much faster, with no quality loss. Needs H.264 clips that match the frame size and rate.</span>
          </span>
        </label>
      </Section>
      <div className="grid gap-2 p-3">
        <p className="tabular-nums">{size.width}×{size.height}, {project.settings.fps} fps, {clock((range.end - range.start) / 1e6)}</p>
        {blocked && <p className="text-alert">Some clips use missing files. Import those files again first.</p>}
        <button className="btn btn-primary" disabled={blocked || range.end <= range.start} onClick={add}>Add to render queue</button>
      </div>
    </section>
  );
}

function JobRow({ job }: { job: Job }) {
  return (
    <li className="grid gap-1 border-b border-line p-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-bright">{job.filename}</span>
        {job.url && (
          <a className="underline hover:text-bright" href={job.url} download={job.filename}>Download</a>
        )}
        <Tool icon="close" size={16} label={`Remove ${job.filename}`} disabled={job.status === 'rendering'} onClick={() => removeJob(job.id)} />
      </div>
      <span className="text-xs text-dim">{job.summary}</span>
      {job.status === 'rendering' ? (
        <progress className="h-1.5 w-full" value={job.progress} aria-label={`${job.filename} progress`} />
      ) : (
        <span className={`text-xs ${job.status === 'failed' ? 'text-alert' : ''}`}>
          {{ waiting: 'Waiting', done: 'Done', failed: 'Failed' }[job.status]}
          {job.detail && `: ${job.detail}`}
        </span>
      )}
    </li>
  );
}

function RenderQueue() {
  const { jobs, running } = useQueue();
  const waiting = jobs.some((j) => j.status === 'waiting');
  return (
    <section aria-label="Render queue" className="flex min-h-0 flex-col bg-panel">
      <h2 className="flex h-8.5 shrink-0 items-center border-b border-line bg-base px-3.5 text-bright">Render queue</h2>
      <ul className="min-h-0 flex-1 overflow-y-auto">
        {jobs.map((j) => (
          <JobRow key={j.id} job={j} />
        ))}
        {!jobs.length && <li className="p-4 text-center">No jobs in the queue</li>}
      </ul>
      <div className="border-t border-line p-3">
        {running ? (
          <button className="btn w-full" onClick={stopQueue}>Stop</button>
        ) : (
          <button className="btn btn-primary w-full" disabled={!waiting} onClick={() => void runQueue()}>Render all</button>
        )}
      </div>
    </section>
  );
}

export function DeliverPage() {
  return (
    <div className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,66fr)_minmax(0,34fr)]">
      <div className="grid min-h-0 grid-cols-[clamp(230px,24vw,330px)_minmax(0,1fr)_clamp(210px,21vw,300px)] gap-px bg-line">
        <RenderSettings />
        <Preview />
        <RenderQueue />
      </div>
      <Timeline mode="free" />
    </div>
  );
}
