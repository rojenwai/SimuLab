'use client';

import { useCallback, useEffect, useState } from 'react';
import type { CustomSpec } from '@simulab/engine';
import { ApiError, gallery, type SimSummary } from '@/sim/gallery';

/**
 * Browse, run and fork published simulations.
 *
 * Running a gallery entry loads its compiled IR straight into the engine --
 * a stranger's JavaScript is never evaluated. Forking pulls their source into
 * your editor, where compiling it is your own choice.
 */
export function GalleryPanel({
  onRun,
  onFork,
  refreshKey,
}: {
  onRun: (spec: CustomSpec) => void;
  onFork: (source: string) => void;
  refreshKey: number;
}) {
  const [sims, setSims] = useState<SimSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async (q: string) => {
    setError(null);
    try {
      setSims(await gallery.list(q || undefined));
    } catch (e) {
      setSims(null);
      setError(e instanceof ApiError ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => refresh(query), 250);
    return () => clearTimeout(id);
  }, [query, refresh, refreshKey]);

  const act = async (id: string, fn: () => Promise<void>) => {
    setBusy(id);
    try {
      await fn();
      await refresh(query);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search the gallery…"
        className="w-full rounded border border-edge bg-[#0d121d] px-2 py-1 text-[11px] text-slate-200 placeholder:text-slate-600"
      />

      {error && (
        <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-300">
          {error}
        </div>
      )}

      {sims === null && !error && <p className="text-[11px] text-slate-600">Loading…</p>}

      {sims?.length === 0 && (
        <p className="text-[11px] text-slate-600">
          Nothing published yet. Build something in the Build tab and hit Publish.
        </p>
      )}

      <div className="space-y-1.5">
        {sims?.map((s) => (
          <div key={s.id} className="rounded border border-edge bg-[#0d121d] px-2 py-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-xs text-slate-200">{s.name}</span>
              {s.mine && <span className="shrink-0 rounded bg-sky-500/15 px-1 text-[9px] text-sky-300">yours</span>}
            </div>

            {s.description && <p className="mt-0.5 line-clamp-2 text-[10px] text-slate-500">{s.description}</p>}

            <div className="mt-1 flex flex-wrap gap-x-2 font-mono text-[9px] text-slate-600">
              <span>{s.topology}</span>
              <span>{s.scheduler}</span>
              <span>{s.rule_count} rules</span>
              <span>{s.entity_count.toLocaleString()} entities</span>
              {s.forks > 0 && <span>{s.forks} forks</span>}
              {s.forked_from && <span className="text-slate-500">forked</span>}
            </div>

            <div className="mt-1.5 flex gap-1">
              <button
                disabled={busy === s.id}
                onClick={() => act(s.id, async () => onRun((await gallery.get(s.id)).spec))}
                className="rounded bg-sky-500/90 px-2 py-0.5 text-[10px] font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-40"
                title="Run the compiled IR. Their source is never evaluated."
              >
                Run
              </button>
              <button
                disabled={busy === s.id}
                onClick={() =>
                  act(s.id, async () => {
                    const fork = await gallery.fork(s.id);
                    onFork(fork.source);
                  })
                }
                className="rounded border border-edge px-2 py-0.5 text-[10px] text-slate-300 hover:bg-[#1a2233] disabled:opacity-40"
                title="Copy into your editor as a new simulation you own"
              >
                Fork
              </button>
              {s.mine && (
                <button
                  disabled={busy === s.id}
                  onClick={() => act(s.id, () => gallery.remove(s.id))}
                  className="ml-auto rounded px-2 py-0.5 text-[10px] text-slate-600 hover:text-rose-400 disabled:opacity-40"
                >
                  Delete
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
