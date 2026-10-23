import path from "node:path";
import { defineConfig } from "vitest/config";

const DATA_DIR = path.join(process.cwd(), ".vitest-data");
const DB_PATH = path.join(DATA_DIR, "test.db");

export default defineConfig({
  test: {
    globalSetup: ["./tests/globalSetup.ts"],
    environment: "node",
    testTimeout: 20000,
    hookTimeout: 20000,
    // All test files share one scratch SQLite file — run them one at a time
    // rather than risk concurrent writers against it.
    fileParallelism: false,
    env: {
      DATABASE_URL: `file:${DB_PATH}`,
      MEDIA_ROOT: path.join(DATA_DIR, "media"),
      FILES_ROOT: path.join(DATA_DIR, "files"),
      APP_DATA_DIR: path.join(DATA_DIR, "appdata"),
      ADMIN_USERNAME: "admin",
      ADMIN_PASSWORD: "test-admin-password-1",
      SCAN_ON_STARTUP: "false",
      SCAN_INTERVAL_MINUTES: "0",
      COOKIE_SECURE: "false",
      // Offline fallback only — deterministic, no network calls in tests.
      ENABLE_GEOCODING: "false",
      RATE_LIMIT_MAX: "100000",
      LOGIN_RATE_LIMIT_MAX: "100000",
      CORS_ORIGIN: "*",
    },
  },
});
