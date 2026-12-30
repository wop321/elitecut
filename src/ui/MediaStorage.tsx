import { useEffect, useState } from 'react';
import { importFiles } from '../state/media';
import { Tool } from './controls';
import { Icon, type IconName } from './Icon';
import { pickFiles } from './MenuBar';

type Pick = (options?: { id?: string }) => Promise<FileSystemDirectoryHandle>;
const pickFolder = (window as { showDirectoryPicker?: Pick }).showDirectoryPicker;

const MEDIA: [RegExp, IconName][] = [
  [/\.(mp4|mov|mkv|webm|m4v|ts)$/i, 'film'],
  [/\.(wav|mp3|m4a|aac|ogg|opus|flac)$/i, 'audio'],
  [/\.(png|jpe?g|webp|gif|avif|bmp)$/i, 'picture'],
];
const iconOf = (name: string) => MEDIA.find(([type]) => type.test(name))?.[1];

interface Listing {
  folders: FileSystemDirectoryHandle[];
  files: FileSystemFileHandle[];
}

async function list(folder: FileSystemDirectoryHandle): Promise<Listing> {
  const found: Listing = { folders: [], files: [] };
  for await (const entry of folder.values()) {
    if (entry.kind === 'directory') found.folders.push(entry as FileSystemDirectoryHandle);
    else if (iconOf(entry.name)) found.files.push(entry as FileSystemFileHandle);
  }
  const byName = (a: FileSystemHandle, b: FileSystemHandle) => a.name.localeCompare(b.name, undefined, { numeric: true });
  found.folders.sort(byName);
  found.files.sort(byName);
  return found;
}

/** Opened folders stay for this session. The browser asks again in the next one. */
let opened: FileSystemDirectoryHandle[] = [];

/** Folders on this computer, to find media and bring it into the project. */
export function MediaStorage() {
  const [roots, setRoots] = useState(opened);
  const [path, setPath] = useState<FileSystemDirectoryHandle[]>(() => opened.slice(0, 1));
  const [shown, setShown] = useState<Listing>({ folders: [], files: [] });
  const [failed, setFailed] = useState(false);
  const folder = path.at(-1);

  useEffect(() => {
    if (!folder) return;
    let stale = false;
    list(folder).then(
      (found) => {
        if (stale) return;
        setShown(found);
        setFailed(false);
      },
      () => !stale && setFailed(true),
    );
    return () => {
      stale = true;
    };
  }, [folder]);

  const open = async () => {
    try {
      const picked = await pickFolder!.call(window, { id: 'media' });
      opened = [...opened, picked];
      setRoots(opened);
      setPath([picked]);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setFailed(true);
    }
  };
  const bring = async (files: FileSystemFileHandle[]) => importFiles(await Promise.all(files.map((f) => f.getFile())));
  const tile = 'flex w-full flex-col items-center gap-1 rounded-[3px] px-1 py-1.5 text-[11px] hover:bg-raised hover:text-bright';

  return (
    <section aria-label="Media storage" className="flex min-h-0 min-w-0 flex-col bg-panel">
      <div className="flex h-6 shrink-0 items-center gap-1 border-b border-line bg-base px-2 [&_.tool]:h-5.5 [&_.tool]:min-w-6">
        <Tool icon="stepBack" size={16} label="Up one folder" disabled={path.length < 2} onClick={() => setPath(path.slice(0, -1))} />
        <span className="min-w-0 flex-1 truncate text-dim">{path.map((f) => f.name).join(' / ')}</span>
        <Tool icon="importFile" size={18} label="Import all media in this folder" disabled={!shown.files.length} onClick={() => void bring(shown.files)} />
      </div>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Folders" className="w-46.5 shrink-0 overflow-y-auto border-r border-line py-1.5">
          {roots.map((root, i) => (
            <button
              key={i}
              aria-pressed={path[0] === root}
              className={`flex h-5.5 w-full items-center gap-2 px-3 ${path[0] === root ? 'bg-chrome text-bright' : 'hover:text-bright'}`}
              onClick={() => setPath([root])}
            >
              <Icon name="storage" size={15} />
              <span className="truncate">{root.name}</span>
            </button>
          ))}
          <button className="flex h-5.5 w-full items-center gap-2 px-3 hover:text-bright" onClick={() => (pickFolder ? void open() : pickFiles())}>
            <Icon name="plus" size={15} />
            {pickFolder ? 'Open folder…' : 'Import files…'}
          </button>
        </nav>
        <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
          {failed && <p className="p-3 text-alert">This folder cannot be read. Open it again.</p>}
          {folder && !failed && (
            <ul className="grid grid-cols-[repeat(auto-fill,90px)] p-2">
              {shown.folders.map((f) => (
                <li key={f.name}>
                  <button className={tile} title={`Open ${f.name}`} onClick={() => setPath([...path, f])}>
                    <Icon name="folder" size={30} />
                    <span className="w-full truncate text-center">{f.name}</span>
                  </button>
                </li>
              ))}
              {shown.files.map((f) => (
                <li key={f.name}>
                  <button className={tile} title={`Import ${f.name}`} onClick={() => void bring([f])}>
                    <Icon name={iconOf(f.name)!} size={30} />
                    <span className="w-full truncate text-center">{f.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {folder && !failed && !shown.files.length && !shown.folders.length && <p className="nothing">No media in this folder</p>}
          {!folder && !failed && <p className="nothing">No folder open</p>}
        </div>
      </div>
    </section>
  );
}
