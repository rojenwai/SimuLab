'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CustomSpec } from '@simulab/engine';
import { templates } from '@simulab/scenarios';
import type { Command, Compiled } from '@/sim/protocol';
import { Diagnostics } from './Panels';

// CodeMirror touches `document` at import time.
const CodeEditor = dynamic(() => import('./CodeEditor').then((m) => m.CodeEditor), {
  ssr: false,
  loading: () => <div className="p-3 text-[11px] text-slate-600">Loading editor…</div>,
});

const DRAFT_KEY = 'simulab:draft';

export interface BuildPanelProps {
  send: (c: Command) => void;
  compiled: Compiled | null;
  compiling: boolean;
  onRunning: (spec: CustomSpec) => void;
  onPublish: (spec: CustomSpec, source: string) => void;
  publishing: boolean;
  initialSource?: string;
}

export function BuildPanel({
  send,
  compiled,
  compiling,
  onRunning,
  onPublish,
  publishing,
  initialSource,
}: BuildPanelProps) {
  const [source, setSource] = useState<string>(templates[0].source);
  const [autoRun, setAutoRun] = useState(true);
  /** Set when the user pressed Run, so we load the spec the compile returns. */
  const pendingRun = useRef(false);
  const pendingPublish = useRef(false);

  // Restore the last draft, or accept one handed in (fork from the gallery).
  useEffect(() => {
    if (initialSource) {
      setSource(initialSource);
      return;
    }
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem(DRAFT_KEY) : null;
    if (saved) setSource(saved);
  }, [initialSource]);

  // Autosave. Cheap, and losing an hour of rule-writing to a refresh is not.
  useEffect(() => {
    const id = setTimeout(() => window.localStorage.setItem(DRAFT_KEY, source), 400);
    return () => clearTimeout(id);
  }, [source]);

  // Live diagnostics: recompile shortly after typing stops. The compile does
  // not run the simulation, so this is cheap and safe to do continuously.
  useEffect(() => {
    const id = setTimeout(() => send({ t: 'compile', source }), 500);
    return () => clearTimeout(id);
  }, [source, send]);

  // A compile finished. Honour whatever the user asked for when they triggered it.
  useEffect(() => {
    if (!compiled?.spec) return;
    if (pendingRun.current) {
      pendingRun.current = false;
      onRunning(compiled.spec);
    }
    if (pendingPublish.current) {
      pendingPublish.current = false;
      onPublish(compiled.spec, source);
    }
  }, [compiled, onRunning, onPublish, source]);

  const run = useCallback(() => {
    pendingRun.current = true;
    send({ t: 'compile', source });
  }, [send, source]);

  const publish = useCallback(() => {
    pendingPublish.current = true;
    send({ t: 'compile', source });
  }, [send, source]);

  // With auto-run on, a clean compile immediately becomes the running world.
  useEffect(() => {
    if (autoRun && compiled?.spec && !pendingRun.current) onRunning(compiled.spec);
    // Only react to a new compile result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compiled]);

  const ok = compiled?.spec != null && !compiled.error;
  const errors = (compiled?.diagnostics ?? []).filter((d) => d.severity === 'error');
  const runnable = ok && errors.length === 0;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-edge px-3 py-2">
        <select
          onChange={(e) => {
            const t = templates.find((x) => x.id === e.target.value);
            if (t) setSource(t.source);
          }}
          defaultValue={templates[0].id}
          className="min-w-0 flex-1 truncate rounded border border-edge bg-[#0d121d] px-2 py-1 text-[11px] text-slate-300"
          title="Load a starting template"
        >
          {templates.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} — {t.blurb}
            </option>
          ))}
        </select>

        <label className="flex shrink-0 items-center gap-1 text-[10px] text-slate-400" title="Run on every clean compile">
          <input type="checkbox" checked={autoRun} onChange={(e) => setAutoRun(e.target.checked)} />
          auto-run
        </label>

        <button
          onClick={run}
          disabled={compiling}
          className="shrink-0 rounded bg-sky-500 px-2 py-1 text-[11px] font-medium text-slate-950 hover:bg-sky-400 disabled:opacity-40"
          title="Compile and run (Ctrl+Enter)"
        >
          {compiling ? '…' : 'Run'}
        </button>

        <button
          onClick={publish}
          disabled={!runnable || publishing}
          className="shrink-0 rounded border border-edge px-2 py-1 text-[11px] text-slate-300 hover:bg-[#1a2233] disabled:opacity-40"
          title="Publish to the gallery"
        >
          {publishing ? '…' : 'Publish'}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <CodeEditor value={source} onChange={setSource} onRun={run} height="100%" />
      </div>

      <div className="max-h-56 shrink-0 overflow-y-auto border-t border-edge bg-panel px-3 py-2">
        {compiled?.error ? (
          <pre className="whitespace-pre-wrap rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] text-rose-300">
            {compiled.error}
          </pre>
        ) : compiled ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500">
              <span>Static analysis</span>
              <span className={runnable ? 'text-emerald-400' : 'text-amber-400'}>
                {compiled.spec?.program.rules.length ?? 0} rules ·{' '}
                {Object.keys(compiled.spec?.program.schema ?? {}).length} components
              </span>
            </div>
            <Diagnostics diagnostics={compiled.diagnostics} />
          </div>
        ) : (
          <p className="text-[11px] text-slate-600">Compiling…</p>
        )}
      </div>
    </div>
  );
}
