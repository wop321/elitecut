import { expect, test } from 'vitest';
import { createPronouncer } from './pronounce';

const say = createPronouncer({
  gold: {
    the: 'ði', apple: 'ˈæpᵊl', screen: 'skɹˈin', your: 'jʊɹ', stop: 'stˈɑp', to: 'tu',
    record: { DEFAULT: 'ɹˈɛkəɹd', VERB: 'ɹəkˈɔɹd' }, U: 'jˈu', S: 'ˈɛs',
  },
  silver: {},
  names: { kevin: 'kˈɛvən', stopped: 'stˈɑpt' },
  guess: (word) => `<${word}>`,
});

test('small words follow the next sound', () => {
  expect(say('the apple')).toEqual(['ði ˈæpᵊl']);
  expect(say('the screen')).toEqual(['ðə skɹˈin']);
});
test('a word can sound different as a verb', () => {
  expect(say('the record')).toEqual(['ðə ɹˈɛkəɹd']);
  expect(say('to record')).toEqual(['tə ɹəkˈɔɹd']);
  expect(say('Record your screen')[0]).toMatch(/^ɹəkˈɔɹd/);
});
test('endings, names, initials and unknown words', () => {
  expect(say('stops stopped stopping')).toEqual(['stˈɑps stˈɑpt stˈɑpɪŋ']);
  expect(say("Kevin's")).toEqual(['kˈɛvənz']);
  expect(say('U.S.')).toEqual(['jˌuˈɛs.']);
  expect(say('zorb!')).toEqual(['<zorb>!']);
});
test('long text is cut at sentence ends', () => {
  const pieces = say('Stop the apple. '.repeat(60));
  expect(pieces.length).toBeGreaterThan(1);
  expect(pieces.every((p) => p.length <= 350 && p.endsWith('.'))).toBe(true);
});
test('nothing to say', () => expect(say('  ')).toEqual([]));
