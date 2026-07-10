import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'SimuLab — Universal Simulation Sandbox',
  description: 'Model any rule-based system: cellular automata, agents, graph algorithms, schedulers.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Extensions commonly stamp attributes onto <html> and <body> before React
    // hydrates (theme scripts, `cz-shortcut-listen`, and friends). Suppressing
    // here covers those two elements; everything interactive is client-only.
    <html lang="en" suppressHydrationWarning>
      <body className="h-full antialiased" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
