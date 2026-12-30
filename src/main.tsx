import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import './index.css';
import { startPersistence } from './state/media';

void startPersistence();
createRoot(document.getElementById('root')!).render(<App />);
