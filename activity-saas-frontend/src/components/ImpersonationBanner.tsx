import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api, type User } from '../api';

export default function ImpersonationBanner({ user, onEnded }: { user: User; onEnded: () => void }) {
  const [busy, setBusy] = useState(false);
  const bannerRef = useRef<HTMLDivElement>(null);
  const returning = useRef(false);
  useLayoutEffect(() => {
    const banner = bannerRef.current;
    if (!banner) return;
    const update = () => document.documentElement.style.setProperty('--impersonation-banner-height', `${banner.getBoundingClientRect().height}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(banner);
    return () => { observer.disconnect(); document.documentElement.style.removeProperty('--impersonation-banner-height'); };
  }, []);
  function returnToAdmin() {
    if (returning.current) return;
    returning.current = true;
    if (!api.restoreAdminSession()) api.setToken(null);
    onEnded();
  }
  useEffect(() => {
    if (!user.impersonationExpiresAt) return;
    const timer = window.setTimeout(returnToAdmin, Math.max(0, Date.parse(user.impersonationExpiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [user.impersonationExpiresAt, onEnded]);

  async function end() {
    setBusy(true);
    try { await api.request('/auth/impersonation/end', { method: 'POST' }); } catch { /* the original session can still resume after expiry */ }
    returnToAdmin();
  }
  const label = user.partnerSupportPreview
    ? `Read-only ${user.role === 'VENDOR' ? 'vendor' : 'travel agency'} support session`
    : <>You are viewing Voya as <strong>{user.fullName || user.email}</strong> ({user.role.replace('_', ' ')})</>;
  return <div className="impersonation-banner-slot" style={{ height: 'var(--impersonation-banner-height,44px)' }}><div ref={bannerRef} className="impersonation-banner" style={{ position: 'fixed', zIndex: 20, inset: '0 0 auto', background: 'var(--voya-primary, #6d28d9)', color: 'var(--voya-primary-text, var(--voya-on-primary))', minHeight: 44, display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 14, padding: '8px 16px', fontSize: 13, boxShadow: '0 2px 12px rgba(0,0,0,.18)' }}><span>{label}</span><button className="btn small" style={{ background: 'var(--voya-surface, #fff)', color: 'var(--voya-primary, #5b21b6)', borderColor: 'var(--voya-border, #fff)' }} disabled={busy} onClick={() => void end()}>{busy ? 'Ending…' : user.impersonatorRole === 'ADMIN' ? 'Return to Admin' : 'Return to Super Admin'}</button></div></div>;
}
