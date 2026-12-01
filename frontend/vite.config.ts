import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const backendTarget = process.env.VITE_API_BASE_URL || "http://localhost:8000";
const hmrClientPort = Number(process.env.VITE_HMR_CLIENT_PORT || process.env.FRONTEND_PORT || 5173);
const usePolling = process.env.CHOKIDAR_USEPOLLING === "true" || process.env.VITE_USE_POLLING === "true";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    // В Docker Desktop на macOS события FS через Compose Watch надёжнее с polling
    watch: usePolling ? { usePolling: true, interval: 300 } : undefined,
    hmr: {
      clientPort: hmrClientPort,
    },
    proxy: {
      "/api": {
        target: backendTarget,
        changeOrigin: true,
      },
      "/health": {
        target: backendTarget,
        changeOrigin: true,
      },
    },
  },
});
