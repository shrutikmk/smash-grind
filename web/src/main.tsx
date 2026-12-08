import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { applyStoredTheme } from "./lib/dayTheme";
import { hydrateLocalLibrary } from "./lib/diskStore";
import "./index.css";

applyStoredTheme();

void hydrateLocalLibrary().finally(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </StrictMode>,
  );
});
