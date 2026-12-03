import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { router } from "./app/router";
import { installErrorLog } from "./shared/lib/errorLog";
import { DiffView } from "./shared/ui/diff/DiffView";
import { LoginGate } from "./shared/ui/login";
import { MotionProvider } from "./shared/ui/motion-provider";
import { TooltipProvider } from "./shared/ui/tooltip";
import "./index.css";

installErrorLog();

createRoot(document.querySelector("#root")!).render(
  <StrictMode>
    <MotionProvider>
      <TooltipProvider>
        <LoginGate>
          <RouterProvider router={router} />
          <DiffView />
        </LoginGate>
      </TooltipProvider>
    </MotionProvider>
  </StrictMode>,
);
