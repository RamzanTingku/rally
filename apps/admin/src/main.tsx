import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { operations, themeCss } from "@rally/ui";

// Admin is a staff tool: the "operations" theme (docs/design/README.md).
const style = document.createElement("style");
style.textContent = `${themeCss(operations)}body { margin: 0; background: var(--color-paper); color: var(--color-ink); font-family: var(--font-body); }`;
document.head.append(style);

function App() {
  return (
    <main style={{ padding: "var(--space-6)" }}>
      <h1 style={{ fontFamily: "var(--font-heading)" }}>Rally admin</h1>
      <p style={{ color: "var(--color-muted)" }}>Scaffold. The signed-in shell comes with the admin SPA ticket.</p>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
