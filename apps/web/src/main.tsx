import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/app.css';
import { App } from './App';
import { createSightlineLiveAdapter } from './engine/live-adapter';
import { registerSightlineEngine } from './state/engine-bridge';

// Wire real W3-B engine suite (WebGL2 AlphaCompositor, WhipClient, SessionFsm,
// SampleStream, GazeRefiner, KaraokeTts, BundleExporter) into the UI bridge.
registerSightlineEngine(createSightlineLiveAdapter());

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
