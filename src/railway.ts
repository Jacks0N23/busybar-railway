/**
 * Railway's public GraphQL API: the few narrow queries the app sends, and the parsers for their answers.
 * Docs: https://docs.railway.com/guides/public-api
 *
 * Tokens: a project token goes in the `Project-Access-Token` header and reads one project and environment; an
 * account or workspace token goes in `Authorization: Bearer` and reads every project its owner can see.
 */
import { MEASUREMENTS, type DeployStatus, type Load, type Service } from "./model.ts";

export const ENDPOINT = "https://backboard.railway.com/graphql/v2";

export type TokenKind = "project" | "bearer";

/** Where the app looks: one environment of one project. */
export interface Target {
  readonly projectId: string;
  readonly projectName: string;
  readonly environmentId: string;
  readonly environmentName: string;
}

/** The API said no to the token: retrying will not help until the person changes it. */
export class AuthError extends Error {}

export function headers(kind: TokenKind, token: string): Record<string, string> {
  return kind === "project"
    ? { "Content-Type": "application/json", "Project-Access-Token": token }
    : { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
}

type Json = Record<string, unknown>;

function obj(v: unknown): Json | undefined {
  return v !== null && typeof v === "object" ? (v as Json) : undefined;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function edges(connection: unknown): Json[] {
  const list = obj(connection)?.edges;
  if (!Array.isArray(list)) return [];
  const out: Json[] = [];
  for (const e of list) {
    const node = obj(obj(e)?.node);
    if (node) out.push(node);
  }
  return out;
}

/**
 * The `data` of a GraphQL answer. Throws AuthError when the API refused the token, Error for other errors.
 */
export function dataOf(answer: unknown): Json {
  const doc = obj(answer);
  const errors = doc?.errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const message = str(obj(errors[0])?.message) || "GraphQL error";
    if (/not authori[sz]ed|unauthori[sz]ed|invalid token|forbidden|not found/i.test(message)) throw new AuthError(message);
    throw new Error(message);
  }
  const data = obj(doc?.data);
  if (!data) throw new Error("no data in answer");
  return data;
}

// --- Finding the project and environment ---

export const PROJECT_TOKEN_QUERY = "query{projectToken{projectId environmentId project{name} environment{name}}}";

export function parseProjectToken(data: Json): Target {
  const t = obj(data.projectToken);
  const projectId = str(t?.projectId);
  const environmentId = str(t?.environmentId);
  if (!projectId || !environmentId) throw new AuthError("not a project token");
  return {
    projectId,
    environmentId,
    projectName: str(obj(t?.project)?.name) || "Project",
    environmentName: str(obj(t?.environment)?.name) || "env",
  };
}

const ENVS = "id name environments(first:20){edges{node{id name}}}";
export const PROJECT_QUERY = `query($id:String!){project(id:$id){${ENVS}}}`;
export const FIRST_PROJECT_QUERY = `query{projects(first:1){edges{node{${ENVS}}}}}`;

/**
 * The environment named `wanted` (any case), else one called production, else the first. From the answer of
 * PROJECT_QUERY or FIRST_PROJECT_QUERY.
 */
export function parseProject(data: Json, wanted: string): Target {
  const project = obj(data.project) ?? edges(data.projects)[0];
  if (!project) throw new Error("no project found");
  const envs = edges(project.environments);
  const want = wanted.trim().toLowerCase();
  const env =
    envs.find((e) => str(e.name).toLowerCase() === want) ??
    envs.find((e) => str(e.name).toLowerCase() === "production") ??
    envs[0];
  if (!env) throw new Error("project has no environments");
  return {
    projectId: str(project.id),
    projectName: str(project.name) || "Project",
    environmentId: str(env.id),
    environmentName: str(env.name) || "env",
  };
}

// --- Deploys ---

export const DEPLOYS_QUERY =
  "query($e:String!){environment(id:$e){serviceInstances(first:30){edges{node{serviceId serviceName latestDeployment{status createdAt}}}}}}";

const STATUSES = new Set<string>([
  "BUILDING", "CRASHED", "DEPLOYING", "FAILED", "INITIALIZING", "NEEDS_APPROVAL", "QUEUED", "REMOVED", "REMOVING",
  "SKIPPED", "SLEEPING", "SUCCESS", "WAITING",
]);

export function parseDeploys(data: Json): Service[] {
  const out: Service[] = [];
  for (const node of edges(obj(data.environment)?.serviceInstances)) {
    const id = str(node.serviceId);
    if (!id) continue;
    const latest = obj(node.latestDeployment);
    const status = str(latest?.status);
    const since = Date.parse(str(latest?.createdAt));
    out.push({
      id,
      name: str(node.serviceName) || "service",
      status: STATUSES.has(status) ? (status as DeployStatus) : undefined,
      since: Number.isFinite(since) ? since : undefined,
    });
  }
  return out;
}

// --- Money ---

const LIST = MEASUREMENTS.join(",");
/** Usage of the current billing period so far, and Railway's estimate for the whole period, in one request. */
export const MONEY_QUERY =
  `query($p:String!){usage(projectId:$p,measurements:[${LIST}]){measurement value}` +
  `estimatedUsage(projectId:$p,measurements:[${LIST}]){measurement estimatedValue}}`;

export interface Usage {
  readonly soFar: { measurement: string; value: number }[];
  readonly projected: { measurement: string; value: number }[];
}

export function parseMoney(data: Json): Usage {
  const read = (list: unknown, key: string) =>
    (Array.isArray(list) ? list : []).map((row) => ({
      measurement: str(obj(row)?.measurement),
      value: Number(obj(row)?.[key]),
    }));
  return { soFar: read(data.usage, "value"), projected: read(data.estimatedUsage, "estimatedValue") };
}

// --- Resources ---

export const METRICS_QUERY =
  "query($p:String!,$e:String!,$s:DateTime!){metrics(projectId:$p,environmentId:$e,startDate:$s," +
  "measurements:[CPU_USAGE,MEMORY_USAGE_GB],groupBy:[SERVICE_ID],sampleRateSeconds:60){measurement tags{serviceId} values{value}}}";

/** The latest CPU and memory sample of each service, by service id. */
export function parseMetrics(data: Json): Map<string, Load> {
  const cpu = new Map<string, number>();
  const mem = new Map<string, number>();
  const list = Array.isArray(data.metrics) ? data.metrics : [];
  for (const row of list) {
    const r = obj(row);
    const id = str(obj(r?.tags)?.serviceId);
    const values = Array.isArray(r?.values) ? r.values : [];
    const last = Number(obj(values[values.length - 1])?.value);
    if (!id || !Number.isFinite(last)) continue;
    if (r?.measurement === "CPU_USAGE") cpu.set(id, last);
    else if (r?.measurement === "MEMORY_USAGE_GB") mem.set(id, last);
  }
  const out = new Map<string, Load>();
  for (const id of new Set([...cpu.keys(), ...mem.keys()])) out.set(id, { cpu: cpu.get(id) ?? 0, memGb: mem.get(id) ?? 0 });
  return out;
}

// --- Sending ---

/** One GraphQL request. Network errors and non-2xx answers throw Error; a refused token throws AuthError. */
export async function ask(kind: TokenKind, token: string, query: string, variables?: Json): Promise<Json> {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: headers(kind, token),
    body: JSON.stringify(variables ? { query, variables } : { query }),
  });
  if (res.status === 401 || res.status === 403) throw new AuthError(`HTTP ${res.status}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return dataOf(await res.json());
}
