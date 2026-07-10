'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Command, Frame, Inspection, Loaded } from './protocol';

export interface SimState {
  loaded: Loaded | null;
  frame: Frame | null;
  inspection: Inspection | null;
  error: string | null;
}

/**
 * Owns the worker for the lifetime of the page. Commands go out, frames come
 * back. The component tree never sees engine internals.
 */
export function useSimulation(initialScenario: string, initialParams: Record<string, number>) {
  const workerRef = useRef<Worker | null>(null);
  const [state, setState] = useState<SimState>({ loaded: null, frame: null, inspection: null, error: null });

  useEffect(() => {
    const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;

    worker.onmessage = (e: MessageEvent<Loaded | Frame | Inspection | { t: 'error'; message: string }>) => {
      const msg = e.data;
      switch (msg.t) {
        case 'loaded':
          // A new scenario invalidates the old selection.
          setState((s) => ({ ...s, loaded: msg, inspection: null, error: null }));
          break;
        case 'frame':
          setState((s) => ({ ...s, frame: msg }));
          break;
        case 'inspection':
          setState((s) => ({ ...s, inspection: msg }));
          break;
        case 'error':
          setState((s) => ({ ...s, error: msg.message }));
          break;
      }
    };

    worker.postMessage({ t: 'load', scenarioId: initialScenario, params: initialParams } satisfies Command);
    return () => worker.terminate();
    // Intentionally mount-only: the worker is reloaded via the `load` command.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const send = useCallback((cmd: Command) => workerRef.current?.postMessage(cmd), []);

  return { ...state, send };
}
