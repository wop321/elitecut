import { create } from 'zustand';
import { exportProject, type ExportOptions } from '../engine/export/exportProject';
import { player } from '../engine/player';
import type { Project } from '../model/types';

type Settings = Omit<ExportOptions, 'signal' | 'onProgress'>;

export interface Job {
  id: string;
  filename: string;
  summary: string;
  /** The project as it was when the job was added. */
  project: Project;
  settings: Settings;
  status: 'waiting' | 'rendering' | 'done' | 'failed';
  progress: number;
  /** Seconds spent rendering so far. */
  elapsed: number;
  /** Result, speed or error, in words. */
  detail: string;
  url?: string;
}

interface Queue {
  jobs: Job[];
  running: boolean;
}

export const useQueue = create<Queue>()(() => ({ jobs: [], running: false }));

const update = (id: string, patch: Partial<Job>) =>
  useQueue.setState((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }));

let abort: AbortController | null = null;

export function addJob(job: Pick<Job, 'filename' | 'summary' | 'project' | 'settings'>) {
  const next: Job = { ...job, id: crypto.randomUUID(), status: 'waiting', progress: 0, elapsed: 0, detail: '' };
  useQueue.setState((s) => ({ jobs: [...s.jobs, next] }));
}

export function removeJob(id: string) {
  const job = useQueue.getState().jobs.find((j) => j.id === id);
  if (job?.url) URL.revokeObjectURL(job.url);
  useQueue.setState((s) => ({ jobs: s.jobs.filter((j) => j.id !== id) }));
}

export const stopQueue = () => abort?.abort();

/** Renders waiting jobs one after another. A stopped job goes back to waiting. */
export async function runQueue() {
  if (useQueue.getState().running) return;
  player.pause();
  useQueue.setState({ running: true });
  const controller = (abort = new AbortController());
  try {
    for (;;) {
      const job = useQueue.getState().jobs.find((j) => j.status === 'waiting');
      if (!job || controller.signal.aborted) return;
      const { id } = job;
      const began = performance.now();
      let summary = '';
      update(id, { status: 'rendering', progress: 0, elapsed: 0, detail: '' });
      try {
        const blob = await exportProject(player.pool, job.project, {
          ...job.settings,
          signal: controller.signal,
          onProgress: (frame, total, copied) => {
            const seconds = (performance.now() - began) / 1000;
            const speed = total / job.project.settings.fps / seconds;
            summary = `${speed.toFixed(1)}× real time${copied ? `, ${Math.round((copied / total) * 100)}% copied` : ''}`;
            update(id, { progress: frame / total, elapsed: seconds });
          },
        });
        const url = URL.createObjectURL(blob);
        update(id, { status: 'done', progress: 1, elapsed: (performance.now() - began) / 1000, url, detail: `${(blob.size / 1e6).toFixed(1)} MB, ${summary}` });
        Object.assign(document.createElement('a'), { href: url, download: job.filename }).click();
      } catch (e) {
        if (controller.signal.aborted) update(id, { status: 'waiting', progress: 0 });
        else {
          console.error('Export failed', e);
          update(id, { status: 'failed', detail: e instanceof Error ? e.message : String(e) });
        }
      }
    }
  } finally {
    useQueue.setState({ running: false });
  }
}
