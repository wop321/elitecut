import { expect, test } from 'vitest';
import { groupWords, setCaptions } from './captions';
import { transformAt } from './look';
import { addTrack, defaultTransform, insertText, splitClips } from './ops';
import { ANIMATE, FINISH, LIVE, countTo, moveSpans, styleSpan } from './text';
import { TEXT_PRESETS, restyle } from './textPresets';
import type { Project } from './types';

const empty: Project = { settings: { width: 1920, height: 1080, fps: 30, sampleRate: 48000 }, assets: [], tracks: [] };

test('counters keep the way the number is written', () => {
  expect(countTo('$12,500 sold', 0, 0.5)).toBe('$6,250 sold');
  expect(countTo('98.7%', 0, 0.5)).toBe('49.4%');
  expect(countTo('1.000.000 đ', 0, 0.5)).toBe('500.000 đ');
  expect(countTo('3,5 kg', 0, 0.5)).toBe('1,8 kg');
  expect(countTo('0:00', 90, 0)).toBe('1:30');
  expect(countTo('1:30', 0, 0.5)).toBe('0:45');
  expect(countTo('1,000', 0, 0.1)).toBe('100');
  expect(countTo('no number', 0, 0.5)).toBe('no number');
  expect(countTo('2024', 2000, 1)).toBe('2024');
});

test('part of a text can have its own look', () => {
  const red = styleSpan(undefined, 4, 9, { color: '#f00' });
  expect(red).toEqual([{ from: 4, to: 9, color: '#f00' }]);
  const big = styleSpan(red, 6, 12, { size: 2 });
  expect(big).toEqual([{ from: 4, to: 6, color: '#f00' }, { from: 6, to: 9, color: '#f00', size: 2 }, { from: 9, to: 12, size: 2 }]);
  expect(styleSpan(red, 0, 20, { color: undefined })).toBeUndefined();
});

test('styled words keep their style while the text is edited', () => {
  const spans = [{ from: 5, to: 10, color: '#f00' }];
  expect(moveSpans('Your title', 'My Your title', spans)).toEqual([{ from: 8, to: 13, color: '#f00' }]);
  expect(moveSpans('Your title', 'Your big title', spans)?.[0].to).toBe(14);
  expect(moveSpans('Your title', 'Your ', spans)).toBeUndefined();
});

test('every preset uses settings that exist', () => {
  const names = new Set<string>();
  for (const [group, presets] of TEXT_PRESETS) {
    for (const { name, style } of presets) {
      expect(names.has(name), `${group}/${name} twice`).toBe(false);
      names.add(name);
      const { motion, finish } = style;
      for (const [table, used] of [[ANIMATE, motion?.effects], [ANIMATE, motion?.outEffects], [LIVE, motion?.live], [FINISH, finish]] as const) {
        for (const [type, knobs] of Object.entries(used ?? {})) {
          const known = (table as Record<string, { knobs: { key: string; min?: number; max?: number }[] }>)[type]?.knobs;
          expect(known, `${name}: ${type}`).toBeDefined();
          for (const [key, value] of Object.entries(knobs)) {
            if (key === 'on') continue;
            const knob = known.find((k) => k.key === key);
            expect(knob, `${name}: ${type}.${key}`).toBeDefined();
            if (typeof value === 'number') expect(value >= knob!.min! && value <= knob!.max!, `${name}: ${type}.${key}`).toBe(true);
          }
        }
      }
    }
  }
});

test('a cut title comes in once and leaves once', () => {
  const { project } = insertText(empty, 0, undefined, TEXT_PRESETS[1][1][0].style);
  const [a, b] = splitClips(project, 2_000_000).tracks[0].clips;
  expect([a.text!.motion!.in, a.text!.motion!.out, b.text!.motion!.in, b.text!.motion!.out]).toEqual([true, false, false, true]);
});

test('captions know when each word is said, also after a new style', () => {
  const said = ['One', 'two', 'three.'].map((text, i) => ({ text, start: 1e6 + i * 5e5, end: 1.4e6 + i * 5e5 }));
  const project = setCaptions(addTrack(empty, 'video'), groupWords(said, 40));
  const text = project.tracks.find((t) => t.kind === 'text')!.clips[0].text!;
  expect(text.motion).toMatchObject({ in: false, synced: true, sync: [0, 0.5, 1] });
  const pop = restyle(text, TEXT_PRESETS.at(-1)![1][0].style);
  expect(pop.content).toBe('One two three.');
  expect(pop.motion).toMatchObject({ in: true, synced: true, sync: [0, 0.5, 1] });
});

test('rotation and separate zooms move between keyframes', () => {
  const at = (extra: object) => ({ ...defaultTransform(), ...extra });
  const keys = [{ time: 0, transform: at({}) }, { time: 100, transform: at({ rotation: 90, scaleY: 3 }) }];
  expect(transformAt(at({}), keys, 50)).toMatchObject({ rotation: 45, scale: 1, scaleY: 2 });
  expect(transformAt(at({}), [keys[0], { time: 100, transform: at({ scale: 2 }) }], 50)).toEqual({ x: 0, y: 0, scale: 1.5, opacity: 1 });
});
