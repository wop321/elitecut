import { expect, test } from 'vitest';
import { neutralGrade } from '../model/look';
import type { Asset } from '../model/types';
import { editor } from './store';

const photo = (id: string) =>
  ({ id, name: id, kind: 'image', size: 1, duration: 0, width: 10, height: 10, hasAudio: false }) as Asset;

test('undo restores a photo grade but keeps media imported since', () => {
  editor().set({ project: { ...editor().project, assets: [photo('a')] }, past: [], future: [] });
  const grade = { ...neutralGrade(), saturation: 0 };
  editor().commit((p) => ({ ...p, assets: p.assets.map((a) => ({ ...a, grade })) }));
  editor().set({ project: { ...editor().project, assets: [...editor().project.assets, photo('b')] } });

  editor().undo();
  expect(editor().project.assets.map((a) => [a.id, a.grade])).toEqual([['a', undefined], ['b', undefined]]);
  editor().redo();
  expect(editor().project.assets.map((a) => a.grade)).toEqual([grade, undefined]);
});
