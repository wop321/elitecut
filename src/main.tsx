import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import '@fontsource-variable/open-sans';
import './index.css';
import { startPersistence } from './state/media';

void startPersistence();
createRoot(document.getElementById('root')!).render(<App />);
