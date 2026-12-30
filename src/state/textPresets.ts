import { create } from 'zustand';
import type { TextPreset } from '../model/textPresets';
import { editor } from './store';

const KEY = 'text.presets';

function load(): TextPreset[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((p) => typeof p?.name === 'string' && typeof p.style === 'object') : [];
  } catch {
    return [];
  }
}

/** Title presets that the user saved, shared by all projects. */
export const ownPresets = create<{ presets: TextPreset[] }>(() => ({ presets: load() }));

function store(presets: TextPreset[]) {
  ownPresets.setState({ presets });
  try {
    localStorage.setItem(KEY, JSON.stringify(presets));
  } catch {
    editor().set({ notice: 'There is no space left, so the preset is kept only until you close EliteCut.' });
  }
}

export function savePreset(preset: TextPreset) {
  const { sync: _, synced: __, ...motion } = preset.style.motion ?? {};
  const style = { ...preset.style, ...(preset.style.motion && { motion: motion as typeof preset.style.motion }) };
  store([...ownPresets.getState().presets.filter((p) => p.name !== preset.name), { ...preset, style }]);
  editor().set({ notice: `Saved “${preset.name}” under Titles, in Mine.` });
}

export const deletePreset = (name: string) => store(ownPresets.getState().presets.filter((p) => p.name !== name));
