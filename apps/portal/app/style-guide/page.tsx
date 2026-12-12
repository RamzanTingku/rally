import { contrastRatio, cssVariables, shared, themeCss, themes, type ThemeName } from "@rally/ui";

export const metadata = { title: "Rally style guide", robots: { index: false } };

const css = (Object.keys(themes) as ThemeName[]).map((n) => themeCss(themes[n], `.theme-${n}`)).join("\n");

function Theme({ name }: { name: ThemeName }) {
  const t = themes[name];
  const vars = cssVariables(t);
  const background = "paper" in t.color ? t.color.paper : t.color.ivory;
  return (
    <section
      className={`theme-${name}`}
      style={{ background: "var(--color-surface)", padding: "var(--space-6)", fontFamily: "var(--font-body)" }}
    >
      <h2 style={{ fontFamily: "var(--font-heading)", textTransform: "capitalize" }}>{name}</h2>
      <p style={{ color: "var(--color-muted)" }}>
        Headings in {t.font.heading}, text in {t.font.body}, Bangla in {t.font.bangla}: বুকিং নিশ্চিত হয়েছে ৳১৭,০০০
      </p>
      <div
        style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: "var(--space-3)" }}
      >
        {Object.entries(t.color).map(([k, v]) => (
          <figure
            key={k}
            style={{ margin: 0, border: "1px solid var(--color-line)", borderRadius: "var(--radius-card)" }}
          >
            <div style={{ background: v, height: 56, borderRadius: "var(--radius-card) var(--radius-card) 0 0" }} />
            <figcaption style={{ padding: "var(--space-2)", fontSize: 13 }}>
              <strong>{k}</strong>
              <br />
              <code>{v}</code> · {contrastRatio(v, background).toFixed(1)}:1
            </figcaption>
          </figure>
        ))}
      </div>
      <h3>Radii and spacing</h3>
      <div style={{ display: "flex", gap: "var(--space-3)", flexWrap: "wrap", alignItems: "end" }}>
        {Object.entries(t.radius).map(([k, v]) => (
          <div key={k} style={{ border: "2px solid var(--color-ink)", borderRadius: v, padding: "var(--space-3)" }}>
            {k} {v}px
          </div>
        ))}
        {shared.space.map((s) => (
          <div key={s} title={`${s}px`} style={{ width: s, height: s, background: "var(--color-ink)" }} />
        ))}
      </div>
      <details>
        <summary>CSS variables</summary>
        <pre style={{ fontFamily: "var(--font-mono)" }}>
          {Object.entries(vars)
            .map(([k, v]) => `${k}: ${v};`)
            .join("\n")}
        </pre>
      </details>
    </section>
  );
}

/** The design tokens (docs/design/tokens.json) as the apps see them. */
export default function StyleGuide() {
  return (
    <main style={{ maxWidth: 1100, margin: "0 auto", padding: "var(--space-6)" }}>
      <style dangerouslySetInnerHTML={{ __html: css }} />
      <h1 style={{ fontFamily: "var(--font-heading)" }}>Rally style guide</h1>
      <ul>
        {shared.rules.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <Theme name="operations" />
      <Theme name="celebration" />
    </main>
  );
}
