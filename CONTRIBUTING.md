# Contributing to SimuLab

Thanks for helping. Small pull requests are the easiest to review and the quickest to merge.

## Set up

You need Node 20 or newer.

```bash
git clone https://github.com/rojenwai/simulab-sandbox.git
cd simulab-sandbox
npm install
npm run dev        # http://localhost:3000
```

## Before you open a pull request

```bash
npm run typecheck
npm test
npm run build
```

The same checks run on every pull request.

## Adding a simulation

1. Find the closest existing one in `packages/scenarios/src/`, for example `ca.ts` or `agents.ts`.
2. Add yours to that file's list of scenarios. For a whole new family, add a plugin in `plugins.ts`.
3. Add a test in `packages/scenarios/tests/`.

You should not need to change `packages/engine`. If you do, please open an issue first to talk it through.

Never use `Math.random`. Every run must replay exactly from its seed, and `golden.test.ts` fails if an
existing simulation changes behaviour.

## Reporting a problem

Open an issue with what you did, what you expected and what happened. For anything visual, a screenshot
and your browser name help a lot.

By contributing, you agree that your work is released under the [Apache License 2.0](LICENSE).
