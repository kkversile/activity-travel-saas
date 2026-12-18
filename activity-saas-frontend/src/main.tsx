import { Component, StrictMode, Suspense, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { VendorStorefront } from './lazyPages';
import './styles.css';
import './login.css';
import 'leaflet/dist/leaflet.css';
import './theme/platform-theme.css';
import './partner-experience.css';
import { startPlatformTheme } from './theme/platformTheme';
import { AppRenderFailure, AppUpdateProvider } from './updates/AppUpdateProvider';

const stopPlatformTheme = startPlatformTheme();
const hmr = (import.meta as ImportMeta & { hot?: { dispose(callback: () => void): void } }).hot;
hmr?.dispose(stopPlatformTheme);

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('Voya render error', error, info); }
  render() { return this.state.error ? <AppRenderFailure error={this.state.error} /> : this.props.children; }
}

const storefront = document.querySelector<HTMLMetaElement>('meta[name="voya-storefront"]')?.content;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppUpdateProvider><AppErrorBoundary>{storefront ? <Suspense fallback={null}><VendorStorefront slug={storefront} /></Suspense> : <App />}</AppErrorBoundary></AppUpdateProvider>
  </StrictMode>,
);
