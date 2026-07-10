'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Command, Compiled, Frame, Inspection, Loaded, Response } from './protocol';

export interface SimState {
  loaded: Loaded | null;
  frame: Frame | null;
  inspection: Inspection | null;
  compiled: Compiled | null;
  error: string | null;
  /** True while a compile is in flight; the watchdog is armed. */
  compiling: boolean;
}

/** No sandbox can stop `while(true)`. If a compile stalls, we kill the worker. */
const COMPILE_TIMEOUT_MS = 4000;

const initial: SimState = {
  loaded: null,
  frame: null,
  inspection: null,
  compiled: null,
  error: null,
  compiling: false,
};

/**
 * Owns the worker for the lifetime of the page. Commands go out, frames come
 * back. The component tree never sees engine state.
 *
 * A runaway user script can hang the worker's event loop, so `compile` is
 * watchdogged: on timeout we terminate, respawn, and restore whatever was last
 * running successfully.
 */
export function useSimulation(initialScenario: string, initialParams: Record<string, number>) {
  const workerRef = useRef<Worker | null>(null);
  const watchdog = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Replayed after a worker restart. */
  const lastGoodLoad = useRef<Command>({ t: 'load', scenarioId: initialScenario, params: initialParams });
  const [state, setState] = useState<SimState>(initial);

  const clearWatchdog = () => {
    if (watchdog.current) clearTimeout(watchdog.current);
    watchdog.current = null;
  };

  const spawn = useCallback((boot: Command) => {
    const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });

    worker.onmessage = (e: MessageEvent<Response>) => {
      const msg = e.data;
      switch (msg.t) {
        case 'loaded':
          setState((s) => ({ ...s, loaded: msg, inspection: null, error: null }));
          break;
        case 'frame':
          setState((s) => ({ ...s, frame: msg }));
          break;
        case 'compiled':
          clearWatchdog();
          setState((s) => ({ ...s, compiled: msg, compiling: false }));
          break;
        case 'inspection':
          setState((s) => ({ ...s, inspection: msg }));
          break;
        case 'error':
          clearWatchdog();
          setState((s) => ({ ...s, error: msg.message, compiling: false }));
          break;
      }
    };

    workerRef.current = worker;
    worker.postMessage(boot);
    return worker;
  }, []);

  useEffect(() => {
    spawn(lastGoodLoad.current);
    return () => {
      clearWatchdog();
      // Terminate whatever is current, not the worker captured at mount:
      // `restart()` may have replaced it, and that one would otherwise leak.
      workerRef.current?.terminate();
      workerRef.current = null;
    };
    // Mount-only: the worker is re-targeted with `load`, not by re-running this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Kill a wedged worker, bring up a fresh one, restore the last good sim. */
  const restart = useCallback(
    (reason: string) => {
      workerRef.current?.terminate();
      clearWatchdog();
      spawn(lastGoodLoad.current);
      setState((s) => ({
        ...s,
        compiling: false,
        error: reason,
        compiled: { t: 'compiled', spec: null, diagnostics: [], error: reason },
      }));
    },
    [spawn],
  );

  const send = useCallback(
    (cmd: Command) => {
      const worker = workerRef.current;
      if (!worker) return;

      if (cmd.t === 'load' || cmd.t === 'loadCustom') lastGoodLoad.current = cmd;

      if (cmd.t === 'compile') {
        clearWatchdog();
        setState((s) => ({ ...s, compiling: true, error: null }));
        watchdog.current = setTimeout(
          () =>
            restart(
              `Script did not finish in ${COMPILE_TIMEOUT_MS / 1000}s and was terminated. An infinite loop in the source will do this — rules themselves cannot loop forever, but the script body can.`,
            ),
          COMPILE_TIMEOUT_MS,
        );
      }

      worker.postMessage(cmd);
    },
    [restart],
  );

  const clearCompiled = useCallback(() => setState((s) => ({ ...s, compiled: null })), []);
  const clearError = useCallback(() => setState((s) => ({ ...s, error: null })), []);

  return { ...state, send, clearCompiled, clearError };
}
