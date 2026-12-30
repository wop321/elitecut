import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Lets the AI models use several CPU cores. Any host that serves the built app needs these too.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, strictPort: true, headers },
  preview: { headers },
  worker: { format: 'es' },
  // Tells the page that it is being built for the desktop app.
  envPrefix: ['VITE_', 'TAURI_ENV_PLATFORM'],
  // Only a worker imports this, so Vite would find it late and reload the page.
  optimizeDeps: { include: ['onnxruntime-web/wasm'] },
});
