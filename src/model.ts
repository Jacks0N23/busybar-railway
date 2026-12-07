/**
 * The app's state and the rules that turn Railway's answers into signals. Pure: no BUSY Bar or network calls here,
 * so all of it runs under Node in tests/.
 */

/** A deployment status as Railway's API spells it (enum DeploymentStatus). */
export type DeployStatus =
  | "BUILDING"
  | "CRASHED"
  | "DEPLOYING"
  | "FAILED"
  | "INITIALIZING"
  | "NEEDS_APPROVAL"
  | "QUEUED"
  | "REMOVED"
  | "REMOVING"
  | "SKIPPED"
  | "SLEEPING"
  | "SUCCESS"
  | "WAITING";

/** The signal a service shows: green all clear, amber a train on its way in, red stopped, grey nothing running. */
export type Signal = "green" | "amber" | "red" | "grey";

export interface Service {
  readonly id: string;
  readonly name: string;
  /** The status of the latest deployment, or undefined when the service never deployed. */
  readonly status: DeployStatus | undefined;
  /** When the latest deployment was created, ms since 1970. */
  readonly since: number | undefined;
}

/** CPU in vCPU and memory in GB, the latest sample of one service. */
export interface Load {
  readonly cpu: number;
  readonly memGb: number;
}

/** Usage cost in USD: the billing period so far, and Railway's estimate for the whole period. */
export interface Money {
  readonly soFar: number;
  readonly projected: number;
  /** When `soFar` was read, ms since 1970: the meter ticks on from there. */
  readonly at: number;
}

export function signalOf(status: DeployStatus | undefined): Signal {
  switch (status) {
    case "SUCCESS":
      return "green";
    case "BUILDING":
    case "DEPLOYING":
    case "INITIALIZING":
    case "QUEUED":
    case "WAITING":
    case "NEEDS_APPROVAL":
      return "amber";
    case "CRASHED":
    case "FAILED":
      return "red";
    default:
      return "grey";
  }
}

/** Order on the boards: problems first, then trains on their way in, then the rest. */
const RANK: Record<Signal, number> = { red: 0, amber: 1, green: 2, grey: 3 };

/** The services with problems on top; the same signal keeps Railway's order by name. */
export function board(services: readonly Service[]): Service[] {
  return [...services].sort(
    (a, b) => RANK[signalOf(a.status)] - RANK[signalOf(b.status)] || a.name.localeCompare(b.name),
  );
}

/** A word for the status, short enough for the front display. */
export function statusWord(status: DeployStatus | undefined): string {
  switch (status) {
    case undefined:
      return "No deploys";
    case "NEEDS_APPROVAL":
      return "Needs OK";
    case "INITIALIZING":
      return "Starting";
    default:
      return status.charAt(0) + status.slice(1).toLowerCase();
  }
}

export type AlertKind = "derailed" | "recovered";

export interface Alert {
  readonly kind: AlertKind;
  readonly service: Service;
}

/**
 * What changed between two readings that deserves a sound: a service that turned red, or came back to green from
 * red. Services seen for the first time raise nothing: what was already true at launch is not news.
 */
export function alerts(before: readonly Service[], after: readonly Service[]): Alert[] {
  const was = new Map(before.map((s) => [s.id, signalOf(s.status)]));
  const out: Alert[] = [];
  for (const service of after) {
    const old = was.get(service.id);
    if (old === undefined) continue;
    const now = signalOf(service.status);
    if (now === "red" && old !== "red") out.push({ kind: "derailed", service });
    else if (now === "green" && old === "red") out.push({ kind: "recovered", service });
  }
  return out;
}

/** "45s", "12m", "3h", "2d": how long ago, in at most three characters. */
export function ago(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86_400)}d`;
}

// --- Money ---

/**
 * Railway's list prices per unit of what its usage API reports. CPU and memory are counted in minutes (vCPU-minutes,
 * GB-minutes), volumes in GB-minutes, egress in GB. From railway.com/pricing: $20 per vCPU and $10 per GB of RAM a
 * month, $0.15 per GB of volume a month, $0.05 per GB out.
 */
export const PRICE: Readonly<Record<string, number>> = {
  CPU_USAGE: 0.000463,
  MEMORY_USAGE_GB: 0.000231,
  DISK_USAGE_GB: 0.00000347,
  NETWORK_TX_GB: 0.05,
};

/** The measurements the money view asks for, priced by PRICE. */
export const MEASUREMENTS = Object.keys(PRICE);

/** USD for a list of `{ measurement, value }`, as the `usage` and `estimatedUsage` queries answer. */
export function dollars(rows: readonly { measurement: string; value: number }[]): number {
  let sum = 0;
  for (const row of rows) {
    const price = PRICE[row.measurement];
    if (price !== undefined && Number.isFinite(row.value)) sum += row.value * price;
  }
  return sum;
}

/** USD a second that the services burn now: CPU and memory at list price. */
export function burnPerSecond(loads: Iterable<Load>): number {
  let perMinute = 0;
  for (const load of loads) perMinute += load.cpu * PRICE.CPU_USAGE + load.memGb * PRICE.MEMORY_USAGE_GB;
  return perMinute / 60;
}

/**
 * The taxi meter: the cost read last, run on at the live burn rate since. It never passes the projection by much, and
 * never runs for more than an hour on one reading.
 */
export function meter(money: Money, ratePerSecond: number, now: number): number {
  const seconds = Math.min(3600, Math.max(0, (now - money.at) / 1000));
  return money.soFar + ratePerSecond * seconds;
}

/** "$12.4731" under $100, "$123.473" under $1000, "$1234.47" under $10k: the last digit is the one that ticks. */
export function usd(value: number): string {
  const v = Math.max(0, value);
  if (v < 100) return `$${v.toFixed(4)}`;
  if (v < 1000) return `$${v.toFixed(3)}`;
  if (v < 10_000) return `$${v.toFixed(2)}`;
  return `$${Math.round(v)}`;
}

/** "$10.3" under $100, "$412" under $1000, "$1.2k" above: short, but $10.30 never reads as $10. */
export function usdShort(value: number): string {
  const v = Math.max(0, value);
  if (v < 100) return `$${Number(v.toFixed(1))}`;
  if (v < 1000) return `$${Math.round(v)}`;
  return `$${(v / 1000).toFixed(1)}k`;
}

/** The share of the budget already spent where the money signal turns amber, and where it turns red. */
export const BUDGET_AMBER = 0.7;
export const BUDGET_RED = 0.9;

/** The money signal: what is spent so far against the budget; none without a budget. */
export function budgetSignal(spent: number, budget: number | undefined): "green" | "amber" | "red" | "grey" {
  if (budget === undefined) return "grey";
  if (spent >= budget * BUDGET_RED) return "red";
  if (spent >= budget * BUDGET_AMBER) return "amber";
  return "green";
}

/** The budget from the settings in USD, or undefined for none ("", "0", nonsense). */
export function parseBudget(text: unknown): number | undefined {
  const n = typeof text === "number" ? text : Number(String(text ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** "0.42" vCPU, "1.5" above 1, "12" above 10. */
export function cpuText(cpu: number): string {
  if (cpu < 1) return cpu.toFixed(2).replace(/^0/, "");
  if (cpu < 10) return cpu.toFixed(1);
  return String(Math.round(cpu));
}

/** "512M", "1.5G". */
export function memText(gb: number): string {
  if (gb < 1) return `${Math.round(gb * 1024)}M`;
  return `${gb < 10 ? gb.toFixed(1) : Math.round(gb)}G`;
}

/** The wait before the next try after `failures` failed requests in a row: 30 s doubling up to 10 minutes. */
export function retryDelay(failures: number): number {
  return Math.min(10 * 60_000, 30_000 * 2 ** Math.max(0, failures - 1));
}
