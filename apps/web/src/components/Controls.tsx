'use client';

import { useEffect } from 'react';
import type { Command, Frame } from '@/sim/protocol';

const SPEEDS: { label: string; tps: number }[] = [
  { label: '0.5×', tps: 5 },
  { label: '1×', tps: 10 },
  { label: '3×', tps: 30 },
  { label: '6×', tps: 60 },
  { label: 'Max', tps: 0 },
];

function Btn({
  onClick,
  children,
  title,
  disabled,
  primary,
}: {
  onClick: () => void;
  children: React.ReactNode;
  title: string;
  disabled?: boolean;
  primary?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      disabled={disabled}
      className={`h-8 min-w-8 rounded px-2 text-xs font-medium transition-colors disabled:opacity-35 ${
        primary
          ? 'bg-sky-500 text-slate-950 hover:bg-sky-400 disabled:hover:bg-sky-500'
          : 'border border-edge bg-panel text-slate-300 hover:bg-[#1a2233]'
      }`}
    >
      {children}
    </button>
  );
}

/**
 * Transport + timeline. Scrubbing issues a `seek`, which the worker services
 * by restoring the nearest keyframe and re-simulating forward — so any tick in
 * the run is reachable, not just the ones we snapshotted.
 */
export function Controls({
  frame,
  send,
  speed,
  setSpeed,
}: {
  frame: Frame | null;
  send: (c: Command) => void;
  speed: number;
  setSpeed: (n: number) => void;
}) {
  const playing = frame?.playing ?? false;
  const done = frame?.done ?? false;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // The code editor is a contenteditable element, not an input.
      const el = e.target as HTMLElement;
      if (el.isContentEditable || el.matches?.('input, textarea, select')) return;
      switch (e.key) {
        case ' ':
          e.preventDefault();
          send({ t: playing ? 'pause' : 'play' });
          break;
        case 'ArrowRight':
          send({ t: 'step', n: e.shiftKey ? 10 : 1 });
          break;
        case 'ArrowLeft':
          send({ t: 'stepBack' });
          break;
        case 'r':
          send({ t: 'reset' });
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playing, send]);

  const maxTick = Math.max(frame?.maxTick ?? 0, frame?.tick ?? 0);

  return (
    <div className="flex flex-col gap-2 border-t border-edge bg-panel px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <Btn onClick={() => send({ t: 'reset' })} title="Reset (R)">
          ⟲
        </Btn>
        <Btn onClick={() => send({ t: 'stepBack' })} title="Step back (←)" disabled={(frame?.tick ?? 0) === 0}>
          ◀|
        </Btn>
        <Btn onClick={() => send({ t: playing ? 'pause' : 'play' })} title="Play/Pause (Space)" disabled={done} primary>
          {playing ? '❚❚' : '▶'}
        </Btn>
        <Btn onClick={() => send({ t: 'step', n: 1 })} title="Step forward (→)" disabled={done}>
          |▶
        </Btn>
        <Btn onClick={() => send({ t: 'step', n: 10 })} title="Step 10 (shift+→)" disabled={done}>
          |▶▶
        </Btn>

        <div className="mx-1 h-5 w-px bg-edge" />

        <div className="flex gap-0.5">
          {SPEEDS.map((s) => (
            <button
              key={s.label}
              onClick={() => {
                setSpeed(s.tps);
                send({ t: 'speed', ticksPerSecond: s.tps });
              }}
              className={`h-8 rounded px-2 text-[11px] transition-colors ${
                speed === s.tps ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:bg-[#1a2233]'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-3 font-mono text-[11px] text-slate-400">
          <span>
            tick <span className="text-slate-100">{frame?.tick ?? 0}</span>
          </span>
          <span>
            t=<span className="text-slate-100">{(frame?.time ?? 0).toFixed(2)}</span>
          </span>
          {done && <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-400">halted</span>}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className="w-8 shrink-0 text-right font-mono text-[10px] text-slate-600">0</span>
        <input
          type="range"
          className="flex-1"
          min={0}
          max={maxTick || 1}
          step={1}
          value={frame?.tick ?? 0}
          onChange={(e) => send({ t: 'seek', tick: Number(e.target.value) })}
          title="Scrub the timeline — restores a keyframe and re-simulates forward"
        />
        <span className="w-10 shrink-0 font-mono text-[10px] text-slate-600">{maxTick}</span>
      </div>
    </div>
  );
}
