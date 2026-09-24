import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      // Only precache the built app shell (JS/CSS/HTML/icons) — no
      // runtimeCaching rules for /api/*, so every API call still goes
      // straight to the network exactly as it does today. This is purely
      // about installability + a fast app-shell load, not offline data.
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,svg}"],
        // Without this, workbox's SPA navigation fallback answers *every*
        // top-level navigation — including a plain <a href="/api/…"> click —
        // with the cached index.html. That silently broke every file
        // download made from a normal link (CSV exports, zip export, report
        // PDFs, DB backup, document download) once the service worker was
        // active, i.e. on any HTTPS deployment. API URLs are never app routes.
        navigateFallbackDenylist: [/^\/api\//],
      },
      manifest: {
        name: "Siris Engineering Archive",
        short_name: "Siris Archive",
        description: "Self-hosted archive for water engineering site photos, videos and files",
        theme_color: "#1c71f0",
        background_color: "#eef7ff",
        display: "standalone",
        start_url: "/",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.VITE_API_PROXY_TARGET ?? "http://localhost:4000",
        changeOrigin: true,
      },
    },
  },
});
