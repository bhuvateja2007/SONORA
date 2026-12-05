import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Register SONORA PWA Service Worker for offline app shell & mobile installability
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .catch(() => {
        // Ignore registration errors in restricted or unsupported browser contexts
      });
  });
}

createRoot(document.getElementById('root')!).render(<App />);
