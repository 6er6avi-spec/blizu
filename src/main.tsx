import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider, I18nProvider, ToastProvider } from "./lib";
import App from "./App";
import { reportRenderError, watchClientErrors } from "./client-log";
import "./styles.css";
import "./marketplace.css";
import "./refined.css";
import "./operator.css";
import "./adriatic-light.css";
import "./controls.css";
import "./telegram.css";
import "./listing-cards.css";
import "./listing-detail.css";
import "./mobile.css";
import "./profile.css";
import "./interface.css";
import "./assistant.css";
import "./desktop-marketplace.css";
import "./category-tiles.css";
import "./mobile-readability.css";
import { MarketProvider } from "./market-state";
import { registerServiceWorker } from "./pwa";
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30000, retry: 1, refetchOnWindowFocus: false },
  },
});
watchClientErrors();
ReactDOM.createRoot(document.getElementById("root")!, {
  // React still prints the error itself.
  onUncaughtError: (error) => { console.error(error); reportRenderError(error); },
  onCaughtError: (error) => { console.error(error); reportRenderError(error); },
}).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <I18nProvider>
          <ToastProvider>
            <AuthProvider>
              <MarketProvider>
                <App />
              </MarketProvider>
            </AuthProvider>
          </ToastProvider>
        </I18nProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
registerServiceWorker();
