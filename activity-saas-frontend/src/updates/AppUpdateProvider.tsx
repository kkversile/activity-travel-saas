import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getUpdateBlock, useUpdateBlock } from './updateBlockers';
import { isDeploymentLoadError, useAppUpdate } from './useAppUpdate';
import './app-update.css';

const UpdateContext = createContext<ReturnType<typeof useAppUpdate> | null>(null);

export function AppUpdateProvider({ children }: { children: ReactNode }) {
  const update = useAppUpdate();
  const block = useUpdateBlock();
  const [dialogOpen, setDialogOpen] = useState(false);
  useEffect(() => {
    if (!update.visible) return;
    const sync = () => setDialogOpen(Boolean(document.querySelector('dialog[open]')));
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] });
    sync();
    return () => observer.disconnect();
  }, [update.visible]);
  return <UpdateContext.Provider value={update}>
    {update.visible && block !== 'quiet' && !dialogOpen && <section className="voya-app-update" aria-label="Application update">
      <div role="status">
        <strong>New version available</strong>
        <p>VOYA has been updated with the latest improvements. Refresh to continue.</p>
        {block && <p>Finish or save your work before refreshing.</p>}
        {update.refreshMessage && <p>{update.refreshMessage}</p>}
      </div>
      <div className="voya-app-update-actions">
        <button className="btn primary" type="button" disabled={Boolean(block) || update.refreshing} onClick={() => void update.refresh()}>
          {update.refreshing ? 'Checking update…' : 'Refresh now'}
        </button>
        <button className="btn" type="button" onClick={update.dismiss}>Later</button>
      </div>
    </section>}
    {children}
  </UpdateContext.Provider>;
}

export function AppRenderFailure({ error }: { error: Error }) {
  const update = useContext(UpdateContext);
  const block = useUpdateBlock();
  const stale = isDeploymentLoadError(error) && Boolean(update?.available);
  return <div className="boot">
    <h2>Voya could not render this screen</h2>
    <p>{error.message}</p>
    {block && <p>Finish or save your work before refreshing.</p>}
    <button className="btn primary" type="button" disabled={Boolean(block) || update?.refreshing} onClick={() => {
      if (getUpdateBlock()) return;
      if (stale) void update?.refresh();
      else window.location.reload();
    }}>{stale ? 'Refresh now' : 'Reload'}</button>
  </div>;
}
