import { expect, test } from 'vitest';
import { groupWords, setCaptions, type CaptionWord } from './captions';
import { createProject } from './ops';

const say = (text: string, from = 0): CaptionWord[] =>
  text.split(' ').map((t, i) => ({ text: t, start: from + i * 300_000, end: from + i * 300_000 + 250_000 }));

test('captions end at sentences and pauses', () => {
  const words = [...say('Hello there. How are you'), ...say('Fine', 5_000_000)];
  expect(groupWords(words, 42).map((c) => c.text)).toEqual(['Hello there.', 'How are you', 'Fine']);
});

test('long sentences wrap to two lines and split into captions that never overlap', () => {
  const captions = groupWords(say('one two three four five six seven eight nine ten eleven twelve thirteen fourteen'), 20);
  expect(captions.length).toBeGreaterThan(1);
  for (const [i, c] of captions.entries()) {
    const lines = c.text.split('\n');
    expect(lines.length).toBeLessThanOrEqual(2);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(24);
    if (i) expect(c.start).toBeGreaterThanOrEqual(captions[i - 1].end);
  }
});

test('joined words have no space between them', () => {
  const words = say('你 好').map((w, i) => ({ ...w, join: i > 0 }));
  expect(groupWords(words, 42)[0].text).toBe('你好');
});

test('transcribing again replaces the captions and leaves other titles alone', () => {
  const p = createProject();
  const once = setCaptions(p, [{ text: 'a', start: 0, end: 1e6 }]);
  const twice = setCaptions(once, [{ text: 'b', start: 0, end: 1e6 }]);
  expect(once.tracks.length).toBe(p.tracks.length + 1);
  expect(twice.tracks.length).toBe(once.tracks.length);
  expect(twice.tracks.flatMap((t) => t.clips.map((c) => c.text?.content))).toEqual(['b']);
});
