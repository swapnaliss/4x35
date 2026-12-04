import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppToasts } from "./app/ui";
import { TooltipProvider } from "./components/ui/Tooltip";
import { startLocale } from "./i18n";
import { ApiError } from "./lib/api";
import { router } from "./router";
import "./styles/app.css";

// Production entry (M1-07): TanStack Query for server state, TanStack Router for the screens.
// Queries retry once, never after a 401: without a session a retry cannot succeed.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: (failures, error) =>
        failures < 1 && !(error instanceof ApiError && error.status === 401),
    },
  },
});

const root = document.getElementById("root");
// `?lng=en-XA` (M3-10) loads the pseudo-locale before the first render; `en` resolves at once.
void startLocale(window.location.search).finally(() => {
  if (!root) return;
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <AppToasts>
            <RouterProvider router={router} />
          </AppToasts>
        </TooltipProvider>
      </QueryClientProvider>
    </StrictMode>,
  );
});
