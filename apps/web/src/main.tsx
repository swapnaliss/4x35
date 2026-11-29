import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppToasts } from "./app/ui";
import { TooltipProvider } from "./components/ui/Tooltip";
import { router } from "./router";
import "./styles/app.css";

// Production entry (M1-07): TanStack Query for server state, TanStack Router for the screens.
const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

const root = document.getElementById("root");
if (root) {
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
}
