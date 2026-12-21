import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import pkg from "./package.json";

export default defineConfig({
  // The app's version (Section.Feature.Fix, kept in step with /VERSION by scripts/bump-version.sh), shown in the nav.
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  // Not the default "assets": that is also the app's own /assets/<id> pages, and nginx treats this folder as files only.
  build: { assetsDir: "static" },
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
        theme_color: "#0b0f14",
        background_color: "#0b0f14",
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
