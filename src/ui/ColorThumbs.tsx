import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { getVisuals, onVisuals } from '../engine/assetVisuals';
import { CanvasCompositor } from '../engine/compositor';
import { imageFrame, type Frame } from '../engine/frames';
import { player } from '../engine/player';
import type { TextMoment } from '../engine/text';
import { clipEnd, findAsset, frameDuration } from '../model/ops';
import type { Asset, Clip, Effect, Grade, TextStyle } from '../model/types';
import { useEditor } from '../state/store';

/** Every small picture is processed at this size. */
export const SHOT = { width: 192, height: 108 };
const IDENTITY = { x: 0, y: 0, scale: 1, opacity: 1 };

/** An unprocessed picture, ready to be drawn with effects and a grade. */
export interface Picture {
  id: string;
  /** Seconds are read from this, for effects that move. */
  time: number;
  frame?: Frame;
  text?: TextStyle;
  /** For text that is shown moving. */
  moment?: TextMoment;
  scale?: number;
}

let shared: CanvasCompositor | null | undefined;

/** One small compositor draws every thumbnail, as browsers allow few GPU contexts. */
function compositor() {
  if (shared === undefined) {
    try {
      shared = new CanvasCompositor(new OffscreenCanvas(SHOT.width, SHOT.height));
    } catch (e) {
      console.error('Thumbnails cannot be drawn', e);
      shared = null;
    }
  }
  return shared;
}

/** Draws a picture through the real effects and grade. */
export function paint(ctx: CanvasRenderingContext2D, picture: Picture, effects?: Effect[], grade?: Grade) {
  const c = compositor();
  if (!c) return;
  const { id, time, text, frame, moment, scale = 1 } = picture;
  const transform = { ...IDENTITY, scale };
  const clip: Clip = { id, start: 0, inPoint: 0, outPoint: 1, volume: 1, transform, text, effects, grade };
  c.draw([{ layer: { clip, sourceTime: time, transform, opacity: 1, brightness: 1, wipe: 1, moment }, frame }]);
  ctx.drawImage(c.canvas, 0, 0, ctx.canvas.width, ctx.canvas.height);
}

/** A copy small enough to redraw many times a second. */
async function shrink(frame: Frame): Promise<Frame> {
  const bitmap = frame.bitmap!;
  const scale = Math.min(1, (SHOT.height * 2) / Math.min(bitmap.width, bitmap.height));
  return {
    ...frame,
    key: `${frame.key}/small`,
    bitmap: await createImageBitmap(bitmap, {
      resizeWidth: Math.max(1, Math.round(bitmap.width * scale)),
      resizeHeight: Math.max(1, Math.round(bitmap.height * scale)),
      resizeQuality: 'medium',
    }),
  };
}

const photos = new WeakMap<ImageBitmap, Promise<Picture>>();

/** The small picture of an image asset. */
export function useAssetPicture(asset?: Asset): Picture | null {
  const id = asset?.kind === 'image' ? asset.id : undefined;
  const [picture, setPicture] = useState<Picture | null>(null);
  useEffect(() => {
    let stale = false;
    const load = async () => {
      if (!id || !player.pool.has(id)) return;
      try {
        const frame = await imageFrame(player.pool, id);
        let small = photos.get(frame.bitmap!);
        if (!small) {
          small = shrink(frame).then((f) => ({ id, time: 0, frame: f }));
          photos.set(frame.bitmap!, small);
        }
        const next = await small;
        if (!stale) setPicture(next);
      } catch {
        // Missing or unreadable files keep an empty thumbnail.
      }
    };
    void load();
    const off = onVisuals(() => void load());
    return () => {
      stale = true;
      off();
    };
  }, [id]);
  return picture?.id === id ? picture : null;
}

/** The clip's picture at the playhead. It holds still during playback. */
export function useClipPicture(clip: Clip | null): Picture | null {
  const asset = useEditor((s) => findAsset(s.project, clip?.assetId));
  const settings = useEditor((s) => s.project.settings);
  const playing = useEditor((s) => s.playing);
  const time = useEditor((s) => {
    if (!clip || s.playing) return 0;
    const step = frameDuration(s.project.settings);
    const at = clip.inPoint + Math.max(clip.start, Math.min(clipEnd(clip) - step, s.playhead)) - clip.start;
    return Math.max(0, asset?.duration ? Math.min(at, asset.duration - step) : at);
  });
  const still = useAssetPicture(asset);
  const [video, setVideo] = useState<Picture | null>(null);
  const id = clip?.id;
  const videoId = asset?.kind === 'video' ? asset.id : undefined;

  useEffect(() => {
    if (!id || !videoId || playing) return;
    let stale = false;
    const load = async () => {
      if (!player.pool.has(videoId)) return;
      try {
        const frame = await player.cache.get(videoId, time, settings.fps);
        if (!frame || stale) return;
        const small = await shrink(frame);
        if (!stale) setVideo({ id, time, frame: small });
      } catch {
        // The viewer reports frames that cannot be decoded.
      }
    };
    // The viewer decodes this frame first, so waiting means it is decoded once.
    const timer = setTimeout(load, 120);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [id, videoId, time, playing, settings.fps]);

  const text = clip?.text;
  const title = useMemo(() => (id && text ? { id, time: 0, text } : null), [id, text]);
  if (title) return title;
  if (videoId) return video?.id === id ? video : null;
  return still;
}

/** The clip's first picture, taken from the thumbnails already made for its media. */
export function useStripPicture(clip: Clip): Picture | null {
  const asset = useEditor((s) => findAsset(s.project, clip.assetId));
  const still = useAssetPicture(asset);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => onVisuals(redraw), []);
  const visuals = asset?.kind === 'video' ? getVisuals(asset.id) : undefined;
  const index = visuals
    ? Math.min(visuals.thumbs.length - 1, Math.floor(clip.inPoint / 1e6 / visuals.thumbInterval))
    : -1;
  const thumb = visuals?.thumbs[index];
  const video = useMemo(() => {
    if (!thumb) return null;
    const { width, height } = thumb as ImageBitmap;
    const frame = { key: `${clip.assetId}:${index}`, width, height, rotation: 0, bitmap: thumb as ImageBitmap };
    return { id: `strip-${clip.id}`, time: clip.inPoint, frame };
  }, [thumb, index, clip.id, clip.assetId, clip.inPoint]);
  return video ?? still;
}

/** One small picture with effects and a grade applied. */
export function Shot({ picture, effects, upTo, grade, className = '' }: {
  picture: Picture | null;
  effects?: Effect[];
  /** Applies only this many effects. */
  upTo?: number;
  grade?: Grade;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!;
    if (picture) paint(ctx, picture, effects?.slice(0, upTo), grade);
    else ctx.clearRect(0, 0, SHOT.width, SHOT.height);
  }, [picture, effects, upTo, grade]);
  return <canvas ref={ref} {...SHOT} className={`block aspect-video w-full bg-black ${className}`} />;
}
