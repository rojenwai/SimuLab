'use client';

/** Route-level boundary. Keeps the shell alive when only the studio fails. */
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex h-screen w-screen items-center justify-center bg-[#080b12] p-6">
      <div className="max-w-xl">
        <p className="font-mono text-[11px] uppercase tracking-widest text-rose-400">Studio error</p>
        <h1 className="mt-2 text-lg font-semibold text-slate-100">{error.message || 'Unknown error'}</h1>
        {error.digest && <p className="mt-1 font-mono text-[11px] text-slate-600">digest {error.digest}</p>}
        <p className="mt-3 text-xs leading-relaxed text-slate-400">
          The engine runs in a Web Worker, so this is a UI fault rather than a simulation fault. Your editor draft is
          autosaved to local storage and will still be there after a reload.
        </p>
        <button
          onClick={reset}
          className="mt-4 rounded bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
        >
          Try again
        </button>
      </div>
    </main>
  );
}
