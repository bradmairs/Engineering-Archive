import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { registerSW } from "virtual:pwa-register";
import "@fontsource-variable/inter/wght.css";
import App from "./App";
import ErrorBoundary from "./components/ErrorBoundary";
import { ApiError } from "./api/client";
import "./index.css";

// A session that ends mid-visit (expired, or signed out elsewhere) used to
// leave pages stuck on "Loading…"; any 401 now re-checks the login.
function onRequestError(err: unknown) {
  if (err instanceof ApiError && err.status === 401 && queryClient.getQueryData(["auth", "me"])) {
    queryClient.setQueryData(["auth", "me"], null);
  }
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onRequestError }),
  defaultOptions: {
    // React Query otherwise holds requests back while the browser thinks it's offline, which looks like "signed out" here
    // and is often wrong on a home network with no internet.
    mutations: { networkMode: "always" },
    queries: {
      networkMode: "always",
      staleTime: 15_000,
      // Trying again only helps when the server or network hiccuped, not when the answer was "no".
      retry: (count, err) => count < 1 && !(err instanceof ApiError && err.status < 500),
    },
  },
});

// After an update, a page opened before it asks for code files that no longer
// exist. Reload once to pick up the new version instead of failing.
window.addEventListener("vite:preloadError", (event) => {
  try {
    const last = Number(sessionStorage.getItem("reloaded-for-update") ?? 0);
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem("reloaded-for-update", String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);

// Register the service worker ourselves so a new release takes over and the
// page reloads by itself (registerType "autoUpdate"), instead of the old
// version lingering until a second manual refresh. Re-check hourly for
// long-lived tabs.
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (registration) setInterval(() => registration.update().catch(() => undefined), 60 * 60 * 1000);
  },
});
