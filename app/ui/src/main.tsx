import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./design/tokens.css";
import "./design/app.css";
import { App } from "./App";
import { SyProvider } from "./store";
import { isTauri } from "./ipc/api";
import { applyPlatformClass } from "./platform";
import { initAppearance } from "./design/appearance";

initAppearance();
applyPlatformClass(document.documentElement, navigator.userAgent, isTauri());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SyProvider>
      <App />
    </SyProvider>
  </StrictMode>,
);
