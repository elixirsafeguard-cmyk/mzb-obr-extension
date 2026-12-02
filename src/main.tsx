import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { startBackgroundRuntime } from './obr/background';
import { initUiScaleForView } from './rules/uiScale';
import { ActionSidebar } from './views/ActionSidebar';
import { BottomActionBar } from './views/BottomActionBar';
import { ModalRouter } from './views/ModalRouter';
import { ClippyAssistant } from './views/ClippyAssistant';

const params = new URLSearchParams(window.location.search);
const view = params.get('view') ?? 'action';

if (view === 'background') {
  startBackgroundRuntime();
} else {
  initUiScaleForView();
  const rootEl = document.getElementById('root');
  if (rootEl) {
    createRoot(rootEl).render(
      <StrictMode>
        {view === 'hud' ? (
          <BottomActionBar />
        ) : view === 'modal' ? (
          <ModalRouter />
        ) : view === 'clippy' ? (
          <ClippyAssistant />
        ) : (
          <ActionSidebar />
        )}
      </StrictMode>
    );
  }
}