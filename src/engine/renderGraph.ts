import { clipDuration, clipEnd, findAsset, frameDuration } from '../model/ops';
import type { Asset, Clip, Project, Us } from '../model/types';

export interface Layer {
  clip: Clip;
  asset?: Asset;
  /** Time in the source media. */
  sourceTime: Us;
  opacity: number;
  /** Multiplies colour; used by dip-to-black. */
  brightness: number;
  /** Shows only the left part of the canvas up to this fraction. */
  wipe: number;
}

/** A transition can never outlast the clip it introduces. */
export const transitionDuration = (c: Clip): Us =>
  c.transitionIn ? Math.min(c.transitionIn.duration, clipDuration(c)) : 0;

/**
 * Everything visible at time `t`, bottom layer first. Preview and export both
 * render from this, so they always agree.
 *
 * During a transition the outgoing clip keeps running past its cut, using spare
 * source media where there is some and holding its last frame where there is not.
 */
export function layersAt(p: Project, t: Us): Layer[] {
  const layers: Layer[] = [];
  const push = (clip: Clip, extra: Partial<Layer>) => {
    const asset = findAsset(p, clip.assetId);
    if (!asset && !clip.text) return;
    let sourceTime = clip.inPoint + (t - clip.start);
    if (asset?.duration) {
      sourceTime = Math.min(sourceTime, asset.duration - frameDuration(p.settings));
    }
    layers.push({
      clip,
      asset,
      sourceTime: Math.max(0, sourceTime),
      opacity: clip.transform.opacity,
      brightness: 1,
      wipe: 1,
      ...extra,
    });
  };

  for (let i = p.tracks.length - 1; i >= 0; i--) {
    const track = p.tracks[i];
    if (track.hidden || track.kind === 'audio') continue;
    const index = track.clips.findIndex((c) => c.start <= t && t < clipEnd(c));
    if (index < 0) continue;
    const clip = track.clips[index];
    const duration = transitionDuration(clip);
    const elapsed = t - clip.start;
    if (!clip.transitionIn || elapsed >= duration) {
      push(clip, {});
      continue;
    }

    const progress = elapsed / duration;
    const before = track.clips[index - 1];
    const outgoing = before && clipEnd(before) === clip.start ? before : undefined;
    switch (clip.transitionIn.type) {
      case 'crossfade':
        if (outgoing) push(outgoing, {});
        push(clip, { opacity: clip.transform.opacity * progress });
        break;
      case 'wipe':
        if (outgoing) push(outgoing, {});
        push(clip, { wipe: progress });
        break;
      case 'dip':
        if (progress < 0.5) {
          if (outgoing) push(outgoing, { brightness: 1 - 2 * progress });
        } else {
          push(clip, { brightness: 2 * progress - 1 });
        }
        break;
    }
  }
  return layers;
}
