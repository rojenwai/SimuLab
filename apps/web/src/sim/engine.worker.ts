/// <reference lib="webworker" />

/**
 * The simulation thread: a thin adapter over SimHost.
 *
 * The engine runs here so a 20ms tick never stalls the render loop. All the
 * logic lives in `host.ts`, which has no worker globals and is driven directly
 * by the integration tests.
 */

import { SimHost } from './host';
import type { Command } from './protocol';

const host = new SimHost((response, transfer = []) =>
  (self as unknown as Worker).postMessage(response, transfer),
);

self.onmessage = (e: MessageEvent<Command>) => host.handle(e.data);

host.startLoop();
