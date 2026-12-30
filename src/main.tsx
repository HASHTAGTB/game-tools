// first: the base styles; every component's own CSS comes after them and builds on them (a box's text
// turns off the global :focus-visible outline, which only works if it loads later)
import "./index.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { router } from "./app/router";
import { installCrossLinks } from "./app/links";
import { installErrorLog } from "./shared/lib/errorLog";
import { DiffView } from "./shared/ui/diff/DiffView";
import { HistoryPopup } from "./shared/ui/history";
import { LoginGate } from "./shared/ui/login";
import { PlayView } from "./shared/ui/play";
import { MotionProvider } from "@game-tools/ui/motion-provider";
import { TooltipProvider } from "@game-tools/ui/tooltip";

installErrorLog();
installCrossLinks();

createRoot(document.querySelector("#root")!).render(
  <StrictMode>
    <MotionProvider>
      <TooltipProvider>
        <LoginGate>
          <RouterProvider router={router} />
          <DiffView />
          <HistoryPopup />
          <PlayView />
        </LoginGate>
      </TooltipProvider>
    </MotionProvider>
  </StrictMode>,
);
