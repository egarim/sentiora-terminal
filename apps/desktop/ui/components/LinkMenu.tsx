import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { actionTarget, getPathActions, type PathAction, type PathInfo } from '../lib/links';

interface Props {
  /** The absolute path the clicked link resolved to. */
  path: string;
  /** Where the click landed, in viewport pixels. */
  x: number;
  y: number;
  onClose: () => void;
}

const LABELS: Record<PathAction, string> = {
  'open-file': 'Open file',
  'open-folder': 'Open folder',
};

/**
 * The menu a path link opens (T-SEN-12): "Open file" for a plain file, "Open folder" for a folder
 * and for anything that could run. There is no "run" entry, and the bridge refuses to open a
 * runnable target even if asked directly.
 */
export function LinkMenu({ path, x, y, onClose }: Props) {
  const [actions, setActions] = useState<PathAction[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const infoRef = useRef<PathInfo | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const stat = async (target: string) => (infoRef.current = await api.statPath(target));
    getPathActions(path, stat)
      .then(found => { if (!cancelled) setActions(found); })
      .catch(err => { if (!cancelled) setError((err as Error).message); });
    return () => { cancelled = true; };
  }, [path]);

  useEffect(() => {
    menuRef.current?.querySelector('button')?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    const onPointer = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [actions, onClose]);

  const choose = (action: PathAction) => {
    api.openPath(actionTarget(path, action, infoRef.current))
      .then(onClose)
      .catch(err => setError((err as Error).message));
  };

  return (
    <div
      ref={menuRef}
      className="link-menu"
      role="menu"
      aria-label={`Actions for ${path}`}
      style={{ position: 'fixed', left: x, top: y, zIndex: 20 }}
    >
      <div className="link-menu__path" title={path}>{path}</div>
      {actions === null && !error ? <div className="link-menu__note">Checking…</div> : null}
      {actions?.length === 0 ? <div className="link-menu__note">Nothing exists at this path.</div> : null}
      {actions?.map(action => (
        <button key={action} type="button" role="menuitem" className="button button--ghost" onClick={() => choose(action)}>
          {LABELS[action]}
        </button>
      ))}
      {error ? <div className="link-menu__note" role="alert">{error}</div> : null}
    </div>
  );
}
