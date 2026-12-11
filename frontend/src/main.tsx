import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { startAnalytics } from "./analytics";
import { prefetchFormToken } from "./api/client";
import { App } from "./App";
import { loadLanguages } from "./i18n";
import "./styles/starter.css";

startAnalytics();
prefetchFormToken();

// The first render waits for the site languages: the address decides the language (/ru/shop).
loadLanguages().finally(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
