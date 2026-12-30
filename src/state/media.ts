import { buildVisuals, dropVisuals } from '../engine/assetVisuals';
import { MediaPool } from '../engine/mediaPool';
import { isFontFile } from '../engine/fonts';
import { player } from '../engine/player';
import { createProject, newId, projectDuration, removeAsset } from '../model/ops';
import type { Asset } from '../model/types';
import { cleanMedia, deleteMedia, loadMasks, loadMedia, loadProject, saveMedia, saveProject } from '../persist/storage';
import { addFonts, startFonts } from './fonts';
import { editor, useEditor } from './store';

const notify = (notice: string) => editor().set({ notice });

/** Reads a file's details. Throws a readable error if it cannot be edited. */
async function probe(id: string, file: File): Promise<Asset> {
  const base = { id, name: file.name, size: file.size };
  const pool = new MediaPool();
  pool.add(id, file);
  try {
    if (file.type.startsWith('image/')) {
      const { width, height } = await pool.bitmap(id).catch(() => {
        throw new Error('this image format is not supported');
      });
      return { ...base, kind: 'image', duration: 0, width, height, hasAudio: false };
    }
    if (!(await pool.input(id).canRead())) throw new Error('this file type is not supported');
    const [video, audio] = await Promise.all([pool.videoTrack(id), pool.audioTrack(id)]);
    if (!video && !audio) throw new Error('it has no video or audio');
    if (video && !(await video.canDecode())) {
      const codec = (await video.getCodec()) ?? 'unknown';
      throw new Error(`this browser cannot decode its video (codec: ${codec})`);
    }
    const hasAudio = !!audio && (await audio.canDecode());
    if (audio && !hasAudio) {
      if (!video) throw new Error('this browser cannot decode its audio');
      notify(`${file.name}: imported without sound, because its audio cannot be decoded.`);
    }
    // The picture sets a video's length, so clips never end on a frozen frame.
    const duration = Math.floor((await (video ?? audio)!.computeDuration()) * 1e6);
    if (duration <= 0) throw new Error('it is empty');
    return {
      ...base,
      kind: video ? 'video' : 'audio',
      duration,
      width: video ? await video.getDisplayWidth() : 0,
      height: video ? await video.getDisplayHeight() : 0,
      hasAudio,
    };
  } finally {
    pool.remove(id);
  }
}

export async function importFiles(files: Iterable<File>): Promise<Asset[]> {
  const imported: Asset[] = [];
  const all = [...files];
  const fonts = all.filter(isFontFile);
  if (fonts.length) await addFonts(fonts);
  for (const file of all.filter((f) => !isFontFile(f))) {
    try {
      const { project, missing } = editor();
      const lost = project.assets.find(
        (a) => missing.includes(a.id) && a.name === file.name && a.size === file.size,
      );
      const asset = lost ?? (await probe(newId(), file));
      player.pool.add(asset.id, file);
      if (lost) {
        editor().set({ missing: editor().missing.filter((id) => id !== lost.id) });
        player.invalidate();
      } else {
        // Imports are not undo steps: undoing an edit should never lose media.
        const s = editor();
        s.set({ project: { ...s.project, assets: [...s.project.assets, asset] } });
      }
      buildVisuals(player.pool, asset);
      imported.push(asset);
      saveMedia(asset.id, file).catch((e) => {
        console.error('Could not store media', e);
        notify(`${file.name} is too big to store here. Import it again after reloading.`);
      });
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      notify(`Could not import ${file.name}: ${reason}.`);
    }
  }
  return imported;
}

/** Deletes an asset and its clips. History is cleared, as its file is gone. */
export function deleteAsset(assetId: string) {
  player.pause();
  const { project } = editor();
  editor().set({
    project: removeAsset(project, assetId),
    past: [],
    future: [],
    selection: [],
    missing: editor().missing.filter((id) => id !== assetId),
  });
  player.forget(assetId);
  dropVisuals(assetId);
}

/** Empties the timeline and the media pool. */
export function newProject() {
  player.pause();
  for (const a of editor().project.assets) {
    player.forget(a.id);
    dropVisuals(a.id);
    void deleteMedia(a.id);
  }
  editor().set({
    project: createProject(),
    past: [],
    future: [],
    selection: [],
    missing: [],
    activeAsset: null,
    playhead: 0,
  });
}

/** Loads the saved project, then keeps it saved. */
export async function startPersistence() {
  await startFonts().catch((e) => {
    console.error('Could not load the saved fonts', e);
    notify('Your saved fonts could not be loaded.');
  });
  try {
    const project = await loadProject();
    if (project) {
      const missing: string[] = [];
      for (const asset of project.assets) {
        const file = await loadMedia(asset.id, asset.size);
        if (file) {
          player.pool.add(asset.id, file);
          buildVisuals(player.pool, asset);
        } else missing.push(asset.id);
      }
      const maskIds = project.tracks.flatMap((t) => t.clips.flatMap((c) => c.mask?.id ?? []));
      const lostMasks = await loadMasks(new Set(maskIds)).catch(() => maskIds.length);
      editor().set({ project, missing });
      if (lostMasks) notify('Some Smart Masks could not be loaded. Track those clips again.');
      if (missing.length) {
        notify(`${missing.length} media file(s) are missing. Import them again to relink them.`);
      }
      if (projectDuration(project)) player.invalidate();
    }
    await cleanMedia(new Set(project?.assets.map((a) => a.id)));
  } catch (e) {
    console.error('Could not load the saved project', e);
    notify('Could not open the saved project, so changes may not be saved.');
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    const { project } = editor();
    saveProject(project).then(
      () => editor().project === project && editor().set({ saved: true }),
      (e) => {
        console.error('Autosave failed', e);
        notify('Autosave failed. Your latest changes are not saved.');
      },
    );
  };
  useEditor.subscribe((s, prev) => {
    if (s.project === prev.project) return;
    clearTimeout(timer);
    timer = setTimeout(save, 400);
    if (s.saved) s.set({ saved: false });
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && timer) save();
  });
}
