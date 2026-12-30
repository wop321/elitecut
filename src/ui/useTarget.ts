import { targetClip } from '../app/actions';
import { useEditor } from '../state/store';

/** The clip that colour and effects tools act on. */
export const useTarget = () =>
  useEditor((s) => targetClip(s.project, s.selection, s.playhead));
