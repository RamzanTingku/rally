import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { tokens } from "@rally/ui";

function App() {
  return (
    <main style={{ fontFamily: tokens.font.sans, color: tokens.color.ink, padding: 24 }}>
      <h1>Rally admin</h1>
      <p>Scaffold. The signed-in shell comes with the admin SPA ticket.</p>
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
