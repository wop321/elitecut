import { create } from 'zustand';
import { dropFont, readFont, useFont, type OwnFont } from '../engine/fonts';
import { player } from '../engine/player';
import { forgetLayouts } from '../engine/text/layout';
import { deleteFont, loadFonts, saveFont } from '../persist/storage';
import { editor } from './store';

/** Fonts that the user added, shared by all projects. */
export const ownFonts = create<{ fonts: OwnFont[] }>(() => ({ fonts: [] }));

function show(fonts: OwnFont[]) {
  forgetLayouts();
  ownFonts.setState({ fonts: fonts.toSorted((a, b) => a.family.localeCompare(b.family)) });
  player.invalidate();
}

/** Gets the saved fonts ready. Titles must not be drawn before this. */
export async function startFonts() {
  const ready: OwnFont[] = [];
  for (const font of await loadFonts()) {
    try {
      await useFont(font);
      ready.push(font);
    } catch (e) {
      console.error(`Could not load the font ${font.family}`, e);
    }
  }
  show(ready);
}

/** Adds and saves font files. Returns the families that were added. */
export async function addFonts(files: Iterable<File>): Promise<string[]> {
  const families = new Set<string>();
  const failed: string[] = [];
  let kept = true;
  for (const file of files) {
    try {
      const data = await file.arrayBuffer();
      const details = await readFont(data, file.name);
      const font: OwnFont = { ...details, id: `${details.family}|${details.weight}|${details.italic}`, data: new Blob([data]) };
      await useFont(font);
      show([...ownFonts.getState().fonts.filter((f) => f.id !== font.id), font]);
      families.add(font.family);
      await saveFont(font).catch((e) => {
        console.error('Could not store a font', e);
        kept = false;
      });
    } catch {
      failed.push(file.name);
    }
  }
  const names = [...families].join(', ');
  const notices = [
    names && (kept ? `Added ${names}. It is saved for all your projects.` : `Added ${names}, but there is no space to save it, so it is gone after you close EliteCut.`),
    failed.length && `Could not read ${failed.join(', ')} as a font.`,
  ].filter(Boolean);
  if (notices.length) editor().set({ notice: notices.join(' ') });
  // Asks the browser not to clear saved work when the disk is nearly full.
  if (names) void navigator.storage.persist?.().catch(() => {});
  return [...families];
}

export async function removeFont(family: string) {
  const { fonts } = ownFonts.getState();
  const gone = fonts.filter((f) => f.family === family);
  for (const { id } of gone) dropFont(id);
  show(fonts.filter((f) => f.family !== family));
  try {
    for (const { id } of gone) await deleteFont(id);
    editor().set({ notice: `Removed ${family}. Titles that use it show another font.` });
  } catch (e) {
    console.error('Could not remove a font', e);
    editor().set({ notice: `${family} could not be removed for good, and may come back.` });
  }
}
