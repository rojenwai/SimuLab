'use client';

import type { Diagnostic } from '@simulab/engine';
import type { ParamSpec, Scenario } from '@simulab/scenarios';
import type { Frame, Inspection, Loaded } from '@/sim/protocol';

export function Panel({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="border-b border-edge">
      <header className="flex items-center justify-between px-3 py-2">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{title}</h2>
        {right}
      </header>
      <div className="px-3 pb-3">{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded border border-edge bg-[#0d121d] px-2 py-1.5" title={hint}>
      <div className="truncate text-[10px] uppercase tracking-wide text-slate-500">{label}</div>
      <div className="font-mono text-sm text-slate-100">{value}</div>
    </div>
  );
}

export function ScenarioPicker({
  scenarios,
  currentId,
  onSelect,
}: {
  scenarios: Scenario[];
  currentId: string;
  onSelect: (id: string) => void;
}) {
  const families: { key: Scenario['family']; label: string }[] = [
    { key: 'ca', label: 'Cellular Automata' },
    { key: 'agents', label: 'Agent-Based' },
    { key: 'graph', label: 'Graph Algorithms' },
    { key: 'scheduling', label: 'Scheduling & Queues' },
  ];

  return (
    <div className="space-y-3">
      {families.map((f) => (
        <div key={f.key}>
          <div className="mb-1 text-[10px] uppercase tracking-wider text-slate-600">{f.label}</div>
          <div className="space-y-0.5">
            {scenarios
              .filter((s) => s.family === f.key)
              .map((s) => (
                <button
                  key={s.id}
                  onClick={() => onSelect(s.id)}
                  title={s.description}
                  className={`w-full truncate rounded px-2 py-1 text-left text-xs transition-colors ${
                    s.id === currentId
                      ? 'bg-sky-500/15 text-sky-300 ring-1 ring-inset ring-sky-500/40'
                      : 'text-slate-300 hover:bg-[#161d2c]'
                  }`}
                >
                  {s.name}
                </button>
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function ParamPanel({
  specs,
  values,
  onChange,
  onApply,
  dirty,
}: {
  specs: ParamSpec[];
  values: Record<string, number>;
  onChange: (key: string, v: number) => void;
  onApply: () => void;
  dirty: boolean;
}) {
  return (
    <div className="space-y-2">
      {specs.map((s) => (
        <label key={s.key} className="block">
          <div className="flex items-baseline justify-between">
            <span className="text-[11px] text-slate-400">{s.label}</span>
            <span className="font-mono text-[11px] text-slate-300">{values[s.key]}</span>
          </div>
          <input
            type="range"
            className="w-full"
            min={s.min}
            max={s.max}
            step={s.step}
            value={values[s.key]}
            onChange={(e) => onChange(s.key, Number(e.target.value))}
          />
        </label>
      ))}
      <button
        onClick={onApply}
        disabled={!dirty}
        className={`w-full rounded px-2 py-1.5 text-xs font-medium transition-colors ${
          dirty ? 'bg-sky-500 text-slate-950 hover:bg-sky-400' : 'cursor-default bg-[#161d2c] text-slate-600'
        }`}
      >
        {dirty ? 'Rebuild simulation' : 'Up to date'}
      </button>
    </div>
  );
}

const SEVERITY: Record<Diagnostic['severity'], string> = {
  error: 'text-rose-400 border-rose-500/30 bg-rose-500/10',
  warning: 'text-amber-400 border-amber-500/30 bg-amber-500/10',
  info: 'text-sky-400 border-sky-500/30 bg-sky-500/10',
};

export function Diagnostics({ diagnostics }: { diagnostics: Diagnostic[] }) {
  if (diagnostics.length === 0) {
    return <p className="text-[11px] text-emerald-400">No issues. Rules terminate and all names resolve.</p>;
  }
  return (
    <ul className="space-y-1">
      {diagnostics.map((d, i) => (
        <li key={i} className={`rounded border px-2 py-1 text-[11px] ${SEVERITY[d.severity]}`}>
          <span className="font-mono opacity-70">{d.code}</span>
          <p className="mt-0.5 text-slate-300">{d.message}</p>
        </li>
      ))}
    </ul>
  );
}

export function Inspector({
  inspection,
  frame,
  onClear,
}: {
  inspection: Inspection | null;
  frame: Frame | null;
  onClear: () => void;
}) {
  if (!inspection) {
    return <p className="text-[11px] text-slate-500">Click any cell, agent or node on the canvas to inspect it.</p>;
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs text-slate-200">
          entity #{inspection.entity}{' '}
          <span className={inspection.alive ? 'text-emerald-400' : 'text-rose-400'}>
            {inspection.alive ? 'alive' : 'dead'}
          </span>
        </span>
        <button onClick={onClear} className="text-[10px] text-slate-500 hover:text-slate-300">
          clear
        </button>
      </div>

      <table className="w-full font-mono text-[11px]">
        <tbody>
          {Object.entries(inspection.components).map(([k, v]) => (
            <tr key={k} className="border-t border-edge/60">
              <td className="py-0.5 pr-2 text-slate-500">{k}</td>
              <td className="py-0.5 text-right text-slate-200">
                {Number.isFinite(v) ? (Number.isInteger(v) ? v : v.toFixed(3)) : '∞'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {inspection.neighbors.length > 0 && (
        <div>
          <div className="text-[10px] uppercase tracking-wide text-slate-600">
            Neighbours ({inspection.neighbors.length})
          </div>
          <div className="font-mono text-[10px] text-slate-400">{inspection.neighbors.join(', ')}</div>
        </div>
      )}

      {frame && (
        <div className="text-[10px] text-slate-600">
          Captured at tick {frame.tick}. Values follow the timeline as you scrub.
        </div>
      )}
    </div>
  );
}

export function RuleProfile({ frame, loaded }: { frame: Frame | null; loaded: Loaded | null }) {
  if (!frame || !loaded) return null;
  const total = frame.ruleStats.reduce((s, r) => s + r.fires, 0) || 1;
  const sorted = [...frame.ruleStats].sort((a, b) => b.fires - a.fires);

  return (
    <div className="space-y-1">
      {sorted.map((r) => (
        <div key={r.id}>
          <div className="flex justify-between text-[10px]">
            <span className="truncate font-mono text-slate-300">{r.id}</span>
            <span className="ml-2 shrink-0 font-mono text-slate-500">{r.fires.toLocaleString()}</span>
          </div>
          <div className="mt-0.5 h-1 overflow-hidden rounded bg-[#161d2c]">
            <div className="h-full rounded bg-sky-500/70" style={{ width: `${(r.fires / total) * 100}%` }} />
          </div>
        </div>
      ))}
      <p className="pt-1 text-[10px] text-slate-600">
        Rule firings this run. A rule at 0 never matched its guard.
      </p>
    </div>
  );
}
