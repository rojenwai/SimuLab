'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { defaults, scenarios, getScenario } from '@simulab/scenarios';
import { Chart, type Series } from '@/components/Chart';
import { Controls } from '@/components/Controls';
import { Diagnostics, Inspector, Panel, ParamPanel, RuleProfile, ScenarioPicker, Stat } from '@/components/Panels';
import { Viewport } from '@/components/Viewport';
import { useSimulation } from '@/sim/useSimulation';

const DEFAULT_SCENARIO = 'game-of-life';
const HISTORY = 240;

export default function Page() {
  const initialParams = useMemo(() => defaults(getScenario(DEFAULT_SCENARIO)), []);
  const { loaded, frame, inspection, error, send } = useSimulation(DEFAULT_SCENARIO, initialParams);

  const [scenarioId, setScenarioId] = useState(DEFAULT_SCENARIO);
  const [params, setParams] = useState<Record<string, number>>(initialParams);
  const [appliedParams, setAppliedParams] = useState<Record<string, number>>(initialParams);
  const [speed, setSpeed] = useState(30);
  const [selected, setSelected] = useState<number | null>(null);

  const scenario = useMemo(() => getScenario(scenarioId), [scenarioId]);
  const dirty = useMemo(
    () => JSON.stringify(params) !== JSON.stringify(appliedParams),
    [params, appliedParams],
  );

  // Rolling metric history for the charts. Reset whenever the timeline rewinds.
  const history = useRef<{ tick: number; entities: number[]; events: number[]; fires: number[]; tps: number[] }>({
    tick: -1,
    entities: [],
    events: [],
    fires: [],
    tps: [],
  });

  const [, forceRender] = useState(0);
  useEffect(() => {
    if (!frame) return;
    const h = history.current;
    if (frame.tick < h.tick) {
      h.entities = [];
      h.events = [];
      h.fires = [];
      h.tps = [];
    }
    if (frame.tick !== h.tick) {
      h.tick = frame.tick;
      h.entities.push(frame.metrics.entities);
      h.events.push(frame.metrics.eventsEmitted);
      h.fires.push(frame.metrics.ruleFires);
      h.tps.push(frame.ticksPerSecond);
      for (const k of ['entities', 'events', 'fires', 'tps'] as const) {
        if (h[k].length > HISTORY) h[k].shift();
      }
      forceRender((n) => n + 1);
    }
  }, [frame]);

  const load = (id: string, p: Record<string, number>) => {
    setSelected(null);
    history.current = { tick: -1, entities: [], events: [], fires: [], tps: [] };
    send({ t: 'load', scenarioId: id, params: p });
    send({ t: 'speed', ticksPerSecond: speed });
  };

  const selectScenario = (id: string) => {
    const p = defaults(getScenario(id));
    setScenarioId(id);
    setParams(p);
    setAppliedParams(p);
    load(id, p);
  };

  const applyParams = () => {
    setAppliedParams(params);
    load(scenarioId, params);
  };

  const pick = (entity: number) => {
    setSelected(entity);
    send({ t: 'inspect', entity });
  };

  // Keep the inspector current as the simulation advances.
  useEffect(() => {
    if (selected !== null && frame) send({ t: 'inspect', entity: selected });
  }, [frame?.tick, selected, send, frame]);

  const populationSeries: Series[] = useMemo(() => {
    const h = history.current;
    if (loaded?.scheduler === 'event') {
      return [{ label: 'events emitted', color: '#a78bfa', values: h.events }];
    }
    return [{ label: 'live entities', color: '#4ade80', values: h.entities }];
  }, [loaded?.scheduler, frame?.tick]);

  const perfSeries: Series[] = useMemo(
    () => [{ label: 'sim ticks/sec', color: '#38bdf8', values: history.current.tps }],
    [frame?.tick],
  );

  const m = frame?.metrics;

  return (
    <main className="flex h-screen w-screen flex-col bg-[#080b12] text-ink">
      <header className="flex items-center gap-3 border-b border-edge bg-panel px-4 py-2">
        <h1 className="text-sm font-semibold tracking-tight">
          Simu<span className="text-sky-400">Lab</span>
        </h1>
        <span className="text-[11px] text-slate-600">universal rule-based simulation sandbox</span>
        <span className="ml-auto font-mono text-[11px] text-slate-500">
          {loaded?.scheduler === 'event' ? 'discrete-event' : 'tick-based'} · {loaded?.componentNames.length ?? 0}{' '}
          components · {loaded?.ruleIds.length ?? 0} rules
        </span>
      </header>

      {error && (
        <div className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-300">{error}</div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Left rail: what to simulate */}
        <aside className="w-60 shrink-0 overflow-y-auto border-r border-edge bg-panel">
          <Panel title="Scenarios">
            <ScenarioPicker scenarios={scenarios} currentId={scenarioId} onSelect={selectScenario} />
          </Panel>
          <Panel title="Parameters">
            <ParamPanel
              specs={scenario.params}
              values={params}
              onChange={(k, v) => setParams((p) => ({ ...p, [k]: v }))}
              onApply={applyParams}
              dirty={dirty}
            />
          </Panel>
        </aside>

        {/* Centre: the simulation itself */}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="border-b border-edge bg-panel px-4 py-2">
            <h2 className="text-xs font-medium text-slate-200">{scenario.name}</h2>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{scenario.description}</p>
          </div>

          <div className="min-h-0 flex-1">
            <Viewport frame={frame} hint={loaded?.render ?? null} onPick={pick} selected={selected} />
          </div>

          <Controls frame={frame} send={send} speed={speed} setSpeed={setSpeed} />
        </div>

        {/* Right rail: what happened */}
        <aside className="w-72 shrink-0 overflow-y-auto border-l border-edge bg-panel">
          <Panel title="Live Analytics">
            <div className="grid grid-cols-2 gap-1.5">
              <Stat label="Entities" value={(m?.entities ?? 0).toLocaleString()} />
              <Stat label="Sim ticks/s" value={(frame?.ticksPerSecond ?? 0).toFixed(0)} hint="Simulation rate, not render fps" />
              <Stat label="ms / tick" value={(frame?.msPerTick ?? 0).toFixed(2)} />
              <Stat label="Rule fires" value={(m?.ruleFires ?? 0).toLocaleString()} />
              <Stat label="Births" value={(m?.spawns ?? 0).toLocaleString()} />
              <Stat label="Deaths" value={(m?.destroys ?? 0).toLocaleString()} />
              <Stat label="Events emitted" value={(m?.eventsEmitted ?? 0).toLocaleString()} />
              <Stat label="Events handled" value={(m?.eventsProcessed ?? 0).toLocaleString()} />
            </div>
          </Panel>

          <Panel title={loaded?.scheduler === 'event' ? 'Events over time' : 'Population over time'}>
            <Chart series={populationSeries} />
          </Panel>

          <Panel title="Throughput">
            <Chart series={perfSeries} height={60} />
          </Panel>

          <Panel title="Inspector">
            <Inspector inspection={inspection} frame={frame} onClear={() => setSelected(null)} />
          </Panel>

          <Panel title="Rule Profile">
            <RuleProfile frame={frame} loaded={loaded} />
          </Panel>

          <Panel
            title="Static Analysis"
            right={
              <span className="font-mono text-[10px] text-slate-600">
                {loaded?.diagnostics.length ?? 0} finding{(loaded?.diagnostics.length ?? 0) === 1 ? '' : 's'}
              </span>
            }
          >
            <Diagnostics diagnostics={loaded?.diagnostics ?? []} />
          </Panel>

          <Panel title="Time Machine">
            <div className="space-y-1 text-[11px] text-slate-400">
              <p>
                <span className="font-mono text-slate-200">{frame?.checkpoints.length ?? 0}</span> keyframes retained.
              </p>
              <p className="text-slate-600">
                Scrubbing restores the nearest keyframe and re-simulates forward. Exact replay is possible because every
                run is deterministic for a given seed.
              </p>
            </div>
          </Panel>
        </aside>
      </div>
    </main>
  );
}
