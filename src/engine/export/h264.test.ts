import { expect, it } from 'vitest';
import { longerPpsId, nalUnits, renumberPacket } from './h264';

const packet = (...nals: number[][]) =>
  new Uint8Array(nals.flatMap((n) => [0, 0, 0, n.length, ...n]));

it('picks distinct PPS numbers whose codes are 8 bits longer', () => {
  const length = (id: number) => 2 * Math.floor(Math.log2(id + 1)) + 1;
  const seen = new Set<number>();
  for (const old of [0, 1, 2, 3, 6]) {
    for (let family = 1; family <= 4; family++) {
      const id = longerPpsId(old, family);
      expect(length(id)).toBe(length(old) + 8);
      seen.add(id);
    }
  }
  expect(seen.size).toBe(20);
});

it('renumbers a slice without disturbing the data after it', () => {
  // IDR slice: first_mb=0 "1", type=7 "0001000", pps=0 "1", then 7 bits and payload.
  const slice = [0x65, 0b10001000, 0b10101010, 0xde, 0xad, 0, 0, 3, 1, 0xbe];
  const [out] = [...nalUnits(renumberPacket(packet([0x6e, 1], [0x06, 5], slice), 1))];
  // PPS 15 is "000010000"; the last bit starts the byte that held "1 0101010".
  expect([...out]).toEqual([0x65, 0b10001000, 0b00001000, 0b00101010, 0xde, 0xad, 0, 0, 3, 1, 0xbe]);
});
