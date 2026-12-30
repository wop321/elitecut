import { describe, expect, it } from 'vitest';
import { layersAt } from '../engine/renderGraph';
import {
  clipEnd,
  editAsset,
  editPoints,
  createProject,
  frameTime,
  insertAsset,
  insertText,
  moveClips,
  projectDuration,
  rippleDelete,
  snap,
  splitClips,
  trimClip,
  updateClips,
} from './ops';
import { SECOND, type Asset, type Project } from './types';

const S = SECOND;
const video: Asset = {
  id: 'v', name: 'v.mp4', kind: 'video', size: 1, duration: 10 * S, width: 1920, height: 1080, hasAudio: true,
};
const image: Asset = { ...video, id: 'i', kind: 'image', duration: 0, hasAudio: false };

function setup(count = 2) {
  let project: Project = { ...createProject(), assets: [video, image] };
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const r = insertAsset(project, video, i * 10 * S);
    project = r.project;
    ids.push(r.clipId);
  }
  const clips = (p: Project) => p.tracks[2].clips;
  return { project, ids, clips };
}

describe('insert and move', () => {
  it('never overlaps: uses the nearest free spot', () => {
    const { project, clips } = setup();
    const p = insertAsset(project, video, 12 * S).project;
    expect(clips(p).map((c) => c.start)).toEqual([0, 10 * S, 20 * S]);
  });

  it('moves freely when there is space and keeps clips sorted', () => {
    const { project, ids, clips } = setup();
    const p = moveClips(project, [ids[0]], 25 * S);
    expect(clips(p).map((c) => [c.id, c.start])).toEqual([[ids[1], 10 * S], [ids[0], 25 * S]]);
  });

  it('clamps to the timeline start', () => {
    const { project, ids, clips } = setup();
    expect(clips(moveClips(project, ids, -5 * S)).map((c) => c.start)).toEqual([0, 10 * S]);
  });

  it('changes track only within the same kind', () => {
    const { project, ids } = setup();
    expect(moveClips(project, [ids[0]], 0, project.tracks[1].id).tracks[1].clips).toHaveLength(1);
    expect(moveClips(project, [ids[0]], 0, project.tracks[3].id).tracks[3].clips).toHaveLength(0);
  });
});

describe('edit modes', () => {
  it('insert splits the clip under the playhead and pushes the rest along', () => {
    const { project, clips } = setup();
    const p = editAsset(project, image, 4 * S, 'insert').project;
    expect(clips(p).map((c) => [c.assetId, c.start])).toEqual([
      ['v', 0], ['i', 4 * S], ['v', 8 * S], ['v', 14 * S],
    ]);
    expect(editPoints(p)).toEqual([0, 4, 8, 14, 24].map((n) => n * S));
  });

  it('append goes last, top goes above and adds a track when full', () => {
    const { project, clips } = setup();
    expect(clips(editAsset(project, image, 0, 'append').project)[2].start).toBe(20 * S);
    const one = editAsset(project, image, 2 * S, 'top').project;
    expect(one.tracks[1].clips[0].start).toBe(2 * S);
    const two = editAsset(one, image, 2 * S, 'top').project;
    expect(two.tracks).toHaveLength(5);
    expect(two.tracks[1].clips[0].start).toBe(2 * S);
  });
});

describe('trim', () => {
  it('moves the source in-point with the start edge', () => {
    const { project, ids, clips } = setup(1);
    const c = clips(trimClip(project, ids[0], 'start', 3 * S))[0];
    expect([c.start, c.inPoint, clipEnd(c)]).toEqual([3 * S, 3 * S, 10 * S]);
  });

  it('cannot extend past the source or into a neighbour', () => {
    const { project, ids, clips } = setup();
    expect(clipEnd(clips(trimClip(project, ids[1], 'end', 99 * S))[1])).toBe(20 * S);
    const short = trimClip(project, ids[0], 'end', 5 * S);
    expect(clipEnd(clips(trimClip(short, ids[0], 'end', 99 * S))[0])).toBe(10 * S);
    const late = trimClip(project, ids[1], 'start', 12 * S);
    expect(clips(trimClip(late, ids[1], 'start', 0))[1].start).toBe(10 * S);
  });

  it('keeps at least one frame', () => {
    const { project, ids, clips } = setup(1);
    const c = clips(trimClip(project, ids[0], 'end', 0))[0];
    expect(clipEnd(c)).toBe(frameTime(1, 30));
  });

  it('lets stills grow in both directions', () => {
    const base = { ...createProject(), assets: [image] };
    const { project, clipId } = insertAsset(base, image, 5 * S);
    const p = trimClip(trimClip(project, clipId, 'start', 1 * S), clipId, 'end', 60 * S);
    const c = p.tracks[2].clips[0];
    expect([c.start, c.inPoint, clipEnd(c)]).toEqual([1 * S, 0, 60 * S]);
  });
});

describe('split and delete', () => {
  it('splits into two clips that continue the source', () => {
    const { project, ids, clips } = setup(1);
    const [a, b] = clips(splitClips(project, 4 * S, ids));
    expect([a.inPoint, a.outPoint, b.start, b.inPoint, b.outPoint]).toEqual([0, 4 * S, 4 * S, 4 * S, 10 * S]);
    expect(a.id).not.toBe(b.id);
  });

  it('ignores a split on a clip edge', () => {
    const { project } = setup();
    expect(splitClips(project, 10 * S)).toEqual(project);
  });

  it('ripple delete closes the gap', () => {
    const { project, ids, clips } = setup(3);
    const p = rippleDelete(project, [ids[1]]);
    expect(clips(p).map((c) => c.start)).toEqual([0, 10 * S]);
    expect(projectDuration(p)).toBe(20 * S);
  });
});

it('snaps to the nearest point within the threshold', () => {
  expect(snap(105, [0, 100, 108], 10)).toBe(108);
  expect(snap(150, [0, 100], 10)).toBeNull();
});

describe('layersAt', () => {
  const withTransition = (type: 'crossfade' | 'dip' | 'wipe') => {
    const { project, ids } = setup();
    return updateClips(project, [ids[1]], (c) => ({ ...c, transitionIn: { type, duration: 2 * S } }));
  };

  it('crossfades over the outgoing clip', () => {
    const layers = layersAt(withTransition('crossfade'), 11 * S);
    expect(layers.map((l) => l.opacity)).toEqual([1, 0.5]);
    expect(layers[0].sourceTime).toBeLessThan(10 * S);
    expect(layersAt(withTransition('crossfade'), 12 * S)).toHaveLength(1);
  });

  it('dips through black', () => {
    expect(layersAt(withTransition('dip'), 10.5 * S)[0].brightness).toBe(0.5);
    expect(layersAt(withTransition('dip'), 11 * S)[0].brightness).toBe(0);
  });

  it('draws text above video', () => {
    const p = insertText(setup().project, 0).project;
    expect(layersAt(p, 0).map((l) => !!l.clip.text)).toEqual([false, true]);
  });
});
