'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CustomSpec } from '@simulab/engine';
import { defaults, getScenario } from '@simulab/scenarios';
import { BuildPanel } from '@/components/BuildPanel';
import { Chart, type Series } from '@/components/Chart';
import { Controls } from '@/components/Controls';
import { GalleryPanel } from '@/components/GalleryPanel';
import { Diagnostics, Inspector, Panel, ParamPanel, RuleProfile, ScenarioPicker, Stat } from '@/components/Panels';
import { Viewport } from '@/components/Viewport';
import { ApiError, gallery } from '@/sim/gallery';
import { useSimulation } from '@/sim/useSimulation';

const DEFAULT_SCENARIO = 'game-of-life';
const HISTORY = 240;

type Tab = 'scenarios' | 'build' | 'gallery';

export default function Studio() {
  const initialParams = useMemo(() => defaults(getScenario(DEFAULT_SCENARIO)), []);
  const { loaded, frame, inspection, compiled, compiling, error, send, clearError } = useSimulation(
    DEFAULT_SCENARIO,
    initialParams,
  );

  // Runs after useSimulation's own mount effect, so the first load is already queued.
  useEffect(() => {
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) send({ t: 'play' });
  }, [send]);

  const [tab, setTab] = useState<Tab>('scenarios');
  const [scenarioId, setScenarioId] = useState(DEFAULT_SCENARIO);
  const [params, setParams] = useState<Record<string, number>>(initialParams);
  const [appliedParams, setAppliedParams] = useState<Record<string, number>>(initialParams);
  const [speed, setSpeed] = useState(30);
  const [selected, setSelected] = useState<number | null>(null);

  const [forkSource, setForkSource] = useState<string | undefined>(undefined);
  const [publishing, setPublishing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [galleryKey, setGalleryKey] = useState(0);

  const scenario = useMemo(() => getScenario(scenarioId), [scenarioId]);
  const dirty = useMemo(() => JSON.stringify(params) !== JSON.stringify(appliedParams), [params, appliedParams]);

  const history = useRef<{ tick: number; entities: number[]; events: number[]; tps: number[] }>({
    tick: -1,
    entities: [],
    events: [],
    tps: [],
  });

  const resetHistory = () => {
    history.current = { tick: -1, entities: [], events: [], tps: [] };
  };

  const [, forceRender] = useState(0);
  useEffect(() => {
    if (!frame) return;
    const h = history.current;
    if (frame.tick < h.tick) {
      h.entities = [];
      h.events = [];
      h.tps = [];
    }
    if (frame.tick !== h.tick) {
      h.tick = frame.tick;
      h.entities.push(frame.metrics.entities);
      h.events.push(frame.metrics.eventsEmitted);
      h.tps.push(frame.ticksPerSecond);
      for (const k of ['entities', 'events', 'tps'] as const) if (h[k].length > HISTORY) h[k].shift();
      forceRender((n) => n + 1);
    }
  }, [frame]);

  const selectScenario = (id: string) => {
    const p = defaults(getScenario(id));
    setScenarioId(id);
    setParams(p);
    setAppliedParams(p);
    setSelected(null);
    resetHistory();
    send({ t: 'load', scenarioId: id, params: p });
    send({ t: 'speed', ticksPerSecond: speed });
  };

  const applyParams = () => {
    setAppliedParams(params);
    setSelected(null);
    resetHistory();
    send({ t: 'load', scenarioId, params });
    send({ t: 'speed', ticksPerSecond: speed });
  };

  /** A custom simulation is loaded as data; it never re-enters the compiler. */
  const runCustom = useCallback(
    (spec: CustomSpec) => {
      setSelected(null);
      resetHistory();
      send({ t: 'loadCustom', spec });
      send({ t: 'speed', ticksPerSecond: speed });
    },
    [send, speed],
  );

  const publish = useCallback(async (spec: CustomSpec, source: string) => {
    setPublishing(true);
    setNotice(null);
    try {
      const saved = await gallery.create(spec, source);
      setNotice(`Published “${saved.name}” to the gallery.`);
      setGalleryKey((k) => k + 1);
    } catch (e) {
      setNotice(e instanceof ApiError ? `Publish failed: ${e.message}` : String(e));
    } finally {
      setPublishing(false);
    }
  }, []);

  const forkIntoEditor = useCallback((source: string) => {
    setForkSource(source);
    setTab('build');
    setNotice('Forked into your editor. It is yours to edit and publish.');
  }, []);

  const pick = (entity: number) => {
    setSelected(entity);
    send({ t: 'inspect', entity });
  };

  useEffect(() => {
    if (selected !== null && frame) send({ t: 'inspect', entity: selected });
  }, [frame?.tick, selected, send, frame]);

  const populationSeries: Series[] = useMemo(
    () =>
      loaded?.scheduler === 'event'
        ? [{ label: 'events emitted', color: '#a78bfa', values: history.current.events }]
        : [{ label: 'live entities', color: '#4ade80', values: history.current.entities }],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loaded?.scheduler, frame?.tick],
  );

  const perfSeries: Series[] = useMemo(
    () => [{ label: 'sim ticks/sec', color: '#38bdf8', values: history.current.tps }],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [frame?.tick],
  );

  const m = frame?.metrics;
  const title = loaded?.custom ? loaded.name : scenario.name;
  const blurb = loaded?.custom ? loaded.description : scenario.description;

  const tabs: { id: Tab; label: string }[] = [
    { id: 'scenarios', label: 'Scenarios' },
    { id: 'build', label: 'Build' },
    { id: 'gallery', label: 'Gallery' },
  ];

  return (
    <main className="flex h-screen w-screen flex-col bg-[#080b12] text-ink">
      <header className="flex items-center gap-3 border-b border-edge bg-panel px-4 py-2">
        <h1 className="text-sm font-semibold tracking-tight">
          Simu<span className="text-sky-400">Lab</span>
        </h1>
        <span className="hidden text-[11px] text-slate-600 lg:inline">universal rule-based simulation sandbox</span>
        <span className="ml-auto hidden font-mono text-[11px] text-slate-500 lg:inline">
          {loaded?.custom && <span className="mr-2 rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-300">custom</span>}
          {loaded?.scheduler === 'event' ? 'discrete-event' : 'tick-based'} · {loaded?.componentNames.length ?? 0}{' '}
          components · {loaded?.ruleIds.length ?? 0} rules
        </span>
        <a
          href="https://github.com/rojenwai/simulab-sandbox"
          target="_blank"
          rel="noreferrer"
          className="ml-auto rounded border border-edge px-2 py-1 text-[11px] text-slate-300 hover:bg-[#1a2233] lg:ml-0"
        >
          Star on GitHub
        </a>
      </header>

      {(error || notice) && (
        <div
          className={`flex items-start gap-2 border-b px-4 py-2 text-xs ${
            error ? 'border-rose-500/30 bg-rose-500/10 text-rose-300' : 'border-sky-500/30 bg-sky-500/10 text-sky-300'
          }`}
        >
          <span className="flex-1">{error ?? notice}</span>
          <button
            onClick={() => {
              clearError();
              setNotice(null);
            }}
            className="shrink-0 opacity-60 hover:opacity-100"
          >
            dismiss
          </button>
        </div>
      )}

      {/* Below lg the three columns stack, simulation first, and the page scrolls. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
        <aside
          className={`${
            tab === 'build' ? 'h-[80vh] lg:h-auto lg:w-[34rem]' : 'lg:w-60'
          } order-2 flex w-full shrink-0 flex-col border-edge bg-panel lg:order-none lg:border-r`}
        >
          <nav className="flex shrink-0 border-b border-edge">
            {tabs.map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`flex-1 px-2 py-2 text-[11px] font-medium transition-colors ${
                  tab === t.id ? 'border-b-2 border-sky-400 text-sky-300' : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>

          {tab === 'scenarios' && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <Panel title="Scenarios">
                <ScenarioPicker currentId={scenarioId} onSelect={selectScenario} />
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
            </div>
          )}

          {tab === 'build' && (
            <div className="min-h-0 flex-1">
              <BuildPanel
                send={send}
                compiled={compiled}
                compiling={compiling}
                onRunning={runCustom}
                onPublish={publish}
                publishing={publishing}
                initialSource={forkSource}
              />
            </div>
          )}

          {tab === 'gallery' && (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <Panel title="Public Gallery">
                <GalleryPanel onRun={runCustom} onFork={forkIntoEditor} refreshKey={galleryKey} />
              </Panel>
            </div>
          )}
        </aside>

        <div className="order-1 flex h-[70vh] min-w-0 shrink-0 flex-col lg:order-none lg:h-auto lg:flex-1 lg:shrink">
          <div className="border-b border-edge bg-panel px-4 py-2">
            <h2 className="text-xs font-medium text-slate-200">{title}</h2>
            <p className="mt-0.5 text-[11px] leading-snug text-slate-500">{blurb}</p>
          </div>

          <div className="min-h-0 flex-1">
            <Viewport frame={frame} hint={loaded?.render ?? null} onPick={pick} selected={selected} />
          </div>

          <Controls frame={frame} send={send} speed={speed} setSpeed={setSpeed} />
        </div>

        <aside className="order-3 w-full shrink-0 border-edge bg-panel lg:order-none lg:w-72 lg:overflow-y-auto lg:border-l">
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
