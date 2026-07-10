'use client';

import dynamic from 'next/dynamic';

/**
 * SimuLab is a canvas driven by a Web Worker. Nothing it renders benefits from
 * server rendering -- there is no content to index, and the first paint is a
 * simulation that cannot exist until the worker boots.
 *
 * So the studio is loaded client-side only. Beyond saving a pointless SSR pass,
 * this removes an entire class of hydration failure: browser extensions
 * (password managers, form fillers) stamp attributes like `fdprocessedid` onto
 * `<button>` and `<input>` elements *after* the server HTML lands and *before*
 * React hydrates. React then compares the mutated DOM against its own render
 * and reports a mismatch it cannot patch up.
 *
 * `suppressHydrationWarning` does not help there: it only covers one element's
 * own attributes and text, not a subtree of buttons. Rendering no interactive
 * server tree at all does.
 */
const Studio = dynamic(() => import('@/components/Studio'), {
  ssr: false,
  loading: () => <Splash />,
});

function Splash() {
  return (
    <main className="flex h-screen w-screen items-center justify-center bg-[#080b12]">
      <div className="flex flex-col items-center gap-3">
        <div className="grid grid-cols-3 gap-1" aria-hidden>
          {/* A glider, the smallest pattern in Life that goes somewhere. */}
          {[0, 1, 0, 0, 0, 1, 1, 1, 1].map((on, i) => (
            <span
              key={i}
              className={`h-2.5 w-2.5 rounded-[2px] ${on ? 'bg-sky-400' : 'bg-[#1e2636]'}`}
              style={on ? { animation: `pulse 1.4s ease-in-out ${i * 0.08}s infinite` } : undefined}
            />
          ))}
        </div>
        <p className="text-[11px] tracking-wide text-slate-600">
          Simu<span className="text-sky-500">Lab</span> — booting simulation engine
        </p>
      </div>
    </main>
  );
}

export default function Page() {
  return <Studio />;
}
