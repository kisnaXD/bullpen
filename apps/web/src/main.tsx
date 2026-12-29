import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./components/App.tsx";
import { desktop } from "./lib/desktop.ts";
import { captureCodes } from "./lib/pair.ts";
import { startTheme } from "./lib/theme.ts";
import "./styles.css";

captureCodes();
startTheme();
if (desktop !== undefined) document.documentElement.classList.add("desktop");

const root = document.getElementById("root");
if (root === null) throw new Error("Missing #root element.");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
