"use client";

/**
 * NFR-09: a page that failed to load says so and offers a retry, never a blank screen. It is shown in English
 * and Bangla together, because the failure may have happened before the language was known.
 */
export default function PageError({ reset }: { error: Error; reset: () => void }) {
  return (
    <main
      role="alert"
      style={{
        maxWidth: 560,
        margin: "0 auto",
        padding: "64px 20px",
        textAlign: "center",
        fontFamily: "var(--font-body)",
      }}
    >
      <h1 style={{ fontFamily: "var(--font-heading)", fontSize: 26, margin: "0 0 8px" }}>This page didn&apos;t load</h1>
      <p style={{ color: "var(--color-muted)", margin: "0 0 4px" }}>
        Check your connection and try again. Nothing you sent was lost.
      </p>
      <p lang="bn" style={{ color: "var(--color-muted)", margin: "0 0 20px", fontFamily: "var(--font-bangla)" }}>
        পেজটি লোড হয়নি। ইন্টারনেট সংযোগ দেখে আবার চেষ্টা করুন।
      </p>
      <button
        type="button"
        onClick={reset}
        style={{
          minHeight: 48,
          padding: "0 22px",
          borderRadius: 10,
          border: 0,
          background: "var(--color-brand, #1f4e8c)",
          color: "var(--color-on-brand, #fff)",
          fontWeight: 600,
          fontSize: 16,
        }}
      >
        Try again · আবার চেষ্টা করুন
      </button>
    </main>
  );
}
