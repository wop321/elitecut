import { expect, test } from 'vitest';
import { spokenText } from './spokenText';

test.each([
  ['It cost $5.99, not $1.', 'It cost five dollars and ninety-nine cents, not one dollar.'],
  ['See you at 3:45pm.', 'See you at three forty-five PM.'],
  ['Born 2026-10-13, or in 1905.', 'Born October thirteenth, twenty twenty-six, or in nineteen oh-five.'],
  ['Shot in 4K at 60fps', 'Shot in four K at sixty frames per second'],
  ['Export 1080p or 720p', 'Export ten eighty P or seven twenty P'],
  ['Meet at 5 in the morning', 'Meet at five in the morning'],
  ['Dr. Smith lives on St. Paul St.', 'Doctor Smith lives on Saint Paul Street.'],
  ['1,234 books & 21st place', 'one thousand, two hundred and thirty-four books and twenty-first place'],
  ['50% of 1,000,000', 'fifty percent of one million'],
  ['1000 fans, 2500 views', 'one thousand fans, two thousand, five hundred views'],
  ['It is -3°C; 1/2 done', 'It is minus three degrees Celsius; a half done'],
  ['The U.S. won 3-2', 'The U.S. won three to two'],
])('%s', (written, spoken) => expect(spokenText(written)).toBe(spoken));
