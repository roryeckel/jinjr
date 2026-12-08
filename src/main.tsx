import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { startRenderLoop } from "./state/render";
import { App } from "./ui/App";

startRenderLoop();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
