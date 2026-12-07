/**
 * Demo mode: a made-up project that runs through a deploy and a crash every two minutes, for a first launch without
 * a token and for the catalog, which runs the app offline. Pure: everything is a function of the time since start.
 */
import { signalOf, type DeployStatus, type Load, type Money, type Service } from "./model.ts";

/** One loop of the story, ms. */
export const DEMO_LOOP_MS = 120_000;

interface Story {
  readonly id: string;
  readonly name: string;
  /** [from ms into the loop, status] in order; the last one before `t` holds. */
  readonly steps: readonly (readonly [number, DeployStatus])[];
  readonly load: Load;
}

const STORIES: readonly Story[] = [
  { id: "d-web", name: "web", steps: [[0, "SUCCESS"]], load: { cpu: 0.21, memGb: 0.38 } },
  {
    id: "d-api",
    name: "api",
    steps: [[0, "BUILDING"], [25_000, "DEPLOYING"], [40_000, "SUCCESS"]],
    load: { cpu: 0.64, memGb: 0.71 },
  },
  {
    id: "d-worker",
    name: "worker",
    steps: [[0, "SUCCESS"], [70_000, "CRASHED"], [105_000, "SUCCESS"]],
    load: { cpu: 0.12, memGb: 0.25 },
  },
  { id: "d-postgres", name: "postgres", steps: [[0, "SUCCESS"]], load: { cpu: 0.08, memGb: 0.52 } },
  { id: "d-redis", name: "redis", steps: [[0, "SUCCESS"]], load: { cpu: 0.02, memGb: 0.06 } },
  { id: "d-cron", name: "nightly-cron", steps: [[0, "SLEEPING"]], load: { cpu: 0, memGb: 0 } },
];

export const DEMO_PROJECT = "acme-shop";
export const DEMO_ENV = "production";

/** The services `elapsed` ms after the demo started, with the time each status began. */
export function demoServices(elapsed: number, now: number): Service[] {
  const t = ((elapsed % DEMO_LOOP_MS) + DEMO_LOOP_MS) % DEMO_LOOP_MS;
  const loopStart = now - t;
  return STORIES.map((story) => {
    let step = story.steps[0];
    for (const s of story.steps) if (s[0] <= t) step = s;
    // A calm status the loop starts with began long ago; a deploy on its way, or a later step, began at its step.
    const since = step[0] === 0 && signalOf(step[1]) !== "amber" ? loopStart - 3 * 3600_000 : loopStart + step[0];
    return { id: story.id, name: story.name, status: step[1], since };
  });
}

/** CPU and memory, with a little wobble so the numbers look alive. */
export function demoLoads(elapsed: number): Map<string, Load> {
  const out = new Map<string, Load>();
  STORIES.forEach((story, i) => {
    const wobble = 1 + 0.15 * Math.sin(elapsed / 9000 + i);
    out.set(story.id, { cpu: story.load.cpu * wobble, memGb: story.load.memGb });
  });
  return out;
}

/** The month's money: a third of a $47 month gone, read just now. */
export function demoMoney(now: number): Money {
  return { soFar: 18.427, projected: 46.9, at: now };
}
