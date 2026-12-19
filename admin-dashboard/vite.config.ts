import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Parth Mobile Care Admin Dashboard - Vite Configuration (Dark Navy Mode Enabled)
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    open: false,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore', 'firebase/functions', 'firebase/storage'],
          xlsx: ['xlsx'],
          pdf: ['jspdf', 'html2canvas'],
          icons: ['lucide-react'],
        },
      },
    },
  },
});

