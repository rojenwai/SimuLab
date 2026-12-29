'use client';

import type { CustomSpec } from '@simulab/engine';

/**
 * Gallery client.
 *
 * There is no account system. The browser mints one opaque owner token and
 * keeps it forever; holding it is what lets you edit or delete a simulation.
 * The server stores only its SHA-256, so a database dump grants nobody rights.
 *
 * The app is usable with the API offline -- every call surfaces `offline` and
 * the Build tab keeps working against localStorage.
 */

// A deployed build with no API configured must never call the visitor's own localhost.
export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ?? (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:8000');

const TOKEN_KEY = 'simulab:owner-token';

export function ownerToken(): string {
  if (typeof window === 'undefined') return '';
  let t = window.localStorage.getItem(TOKEN_KEY);
  if (!t) {
    t = crypto.randomUUID().replace(/-/g, '');
    window.localStorage.setItem(TOKEN_KEY, t);
  }
  return t;
}

export interface SimSummary {
  id: string;
  name: string;
  description: string;
  scheduler: 'tick' | 'event';
  topology: string;
  rule_count: number;
  entity_count: number;
  forked_from: string | null;
  forks: number;
  created_at: string;
  updated_at: string;
  mine: boolean;
}

export interface Sim extends SimSummary {
  spec: CustomSpec;
  source: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!API_BASE) {
    throw new ApiError('The gallery is not hosted on this site. Run SimuLab locally to save and share simulations.', 0);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-Owner-Token': ownerToken(),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError(`Gallery API unreachable at ${API_BASE}. Start it with: npm run api`, 0);
  }

  if (res.status === 204) return undefined as T;
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      // FastAPI puts validation errors in `detail` as a list.
      detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
    } catch {
      /* keep statusText */
    }
    throw new ApiError(detail, res.status);
  }
  return (await res.json()) as T;
}

export const gallery = {
  list: (q?: string) => request<SimSummary[]>(`/api/sims${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  get: (id: string) => request<Sim>(`/api/sims/${id}`),
  create: (spec: CustomSpec, source: string) =>
    request<Sim>('/api/sims', { method: 'POST', body: JSON.stringify({ spec, source }) }),
  update: (id: string, spec: CustomSpec, source: string) =>
    request<Sim>(`/api/sims/${id}`, { method: 'PUT', body: JSON.stringify({ spec, source }) }),
  fork: (id: string) => request<Sim>(`/api/sims/${id}/fork`, { method: 'POST' }),
  remove: (id: string) => request<void>(`/api/sims/${id}`, { method: 'DELETE' }),
};
