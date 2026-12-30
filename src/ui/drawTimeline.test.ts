import { expect, test } from 'vitest';
import type { Track } from '../model/types';
import { rowHeight, splitTracks, trackAt, tracksHeight } from './drawTimeline';

const track = (id: string, kind: Track['kind']) => ({ id, name: id, kind, clips: [] }) as unknown as Track;
const tracks = [track('t', 'text'), track('v2', 'video'), track('v1', 'video'), track('a', 'audio')];

test('video has one half of the timeline, and text shares the other with audio', () => {
  expect(splitTracks(tracks).map((half) => half.map((t) => t.id))).toEqual([['v2', 'v1'], ['t', 'a']]);
});

test('a height inside a half finds the row there', () => {
  const [, lower] = splitTracks(tracks);
  expect(trackAt(lower, 0)?.id).toBe('t');
  expect(trackAt(lower, rowHeight(lower[0]))?.id).toBe('a');
  expect(trackAt(lower, tracksHeight(lower))).toBeNull();
  expect(trackAt(lower, -1)).toBeNull();
});
