import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app';
import { registerServiceWorker } from './notifications-client';
import './styles.css';
import './panel-appearance.css';
import './ui.css';

const root = document.getElementById('root');
if (!root) throw new Error('root element not found');

// O painel instalado como app precisa do service worker mesmo quando o aviso
// ainda não foi ativado: é ele que recebe o push e abre o painel no clique.
void registerServiceWorker();

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
