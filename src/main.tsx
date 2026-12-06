import { SoulsStatusBanner } from './views/SoulsStatusBanner';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { startBackgroundRuntime } from './obr/background';
import { initUiScaleForView } from './rules/uiScale';
import { ActionSidebar } from './views/ActionSidebar';
import { BottomActionBar } from './views/BottomActionBar';
import { ModalRouter } from './views/ModalRouter';
import { ClippyAssistant } from './views/ClippyAssistant';
import { ErrorBoundary } from './components/ErrorBoundary';

const params = new URLSearchParams(window.location.search);
const view = params.get('view') ?? 'action';

if (view === 'background') {
  startBackgroundRuntime();
} else {
  initUiScaleForView();
  window.addEventListener('unhandledrejection', (ev) => {
    console.error(`[MZB UnhandledRejection:${view}]`, ev.reason);
  });
  const rootEl = document.getElementById('root');
  if (rootEl) {
    createRoot(rootEl).render(
      <StrictMode>
        <ErrorBoundary viewName={view}>
          {view === 'hud' ? (
            <BottomActionBar />
          ) : view === 'modal' ? (
            <ModalRouter />
          ) : view === 'clippy' ? (
            <ClippyAssistant />
          ) : view === 'souls_banner' ? (
            <SoulsStatusBanner />
          ) : (
            <ActionSidebar />
          )}
        </ErrorBoundary>
      </StrictMode>
    );
  }
}