/**
 * How a front end should draw a world.
 *
 * This lives in the engine (rather than the scenario package) because a custom
 * simulation authored in the DSL must serialize its render hint alongside its
 * rules. The engine itself never reads these.
 */

export type RenderHint =
  | { kind: 'grid'; width: number; height: number; colorBy: string; palette: string[] }
  | {
      kind: 'agents';
      width: number;
      height: number;
      posX: string;
      posY: string;
      colorBy?: string;
      palette?: string[];
      radius?: number;
    }
  | { kind: 'graph'; posX: string; posY: string; colorBy: string; palette: string[] }
  | { kind: 'gantt'; running: string; stateComp: string };
