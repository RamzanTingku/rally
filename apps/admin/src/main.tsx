import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { operations, themeCss } from "@rally/ui";
import { App } from "./app";
import { I18nProvider } from "./i18n";
import { VideosPage } from "./videos";
import "./styles.css";

// Admin is a staff tool: the "operations" theme (docs/design/README.md).
const style = document.createElement("style");
style.textContent = `${themeCss(operations)}body { margin: 0; background: var(--color-paper); color: var(--color-ink); font-family: var(--font-body); }`;
document.head.append(style);

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");
createRoot(root).render(
  <StrictMode>
    {/* The videos need no server, so they never wait for one that is asleep. */}
    {/^\/videos\/?$/.test(window.location.pathname) ? (
      <I18nProvider>
        <VideosPage />
      </I18nProvider>
    ) : (
      <App waitForServer />
    )}
  </StrictMode>,
);
