'use client';

/**
 * Replaces the root layout when an error escapes every other boundary.
 *
 * Defining this also stops Next reaching for its builtin
 * `client/components/builtin/global-error.js`, whose client reference is the
 * one that goes missing when a stale or cross-bundler `.next` manifest is read.
 *
 * It must render its own <html> and <body>: the root layout is gone by now.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#080b12', color: '#e2e8f0' }}>
        <main
          style={{
            display: 'flex',
            minHeight: '100vh',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          }}
        >
          <div style={{ maxWidth: 640 }}>
            <p style={{ fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: '#f43f5e' }}>
              SimuLab crashed
            </p>
            <h1 style={{ margin: '8px 0 12px', fontSize: 18, fontWeight: 600 }}>{error.message || 'Unknown error'}</h1>
            {error.digest && <p style={{ fontSize: 11, color: '#64748b' }}>digest {error.digest}</p>}
            <p style={{ fontSize: 12, lineHeight: 1.6, color: '#94a3b8' }}>
              The simulation worker is isolated from this page, so nothing you built was lost — drafts autosave to
              local storage.
            </p>
            <button
              onClick={reset}
              style={{
                marginTop: 16,
                borderRadius: 4,
                border: 0,
                background: '#38bdf8',
                color: '#020617',
                padding: '8px 14px',
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Reload the studio
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
