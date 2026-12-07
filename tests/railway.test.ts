import assert from "node:assert/strict";
import { test } from "node:test";

import {
  AuthError,
  dataOf,
  DEPLOYS_QUERY,
  headers,
  METRICS_QUERY,
  MONEY_QUERY,
  parseDeploys,
  parseMetrics,
  parseMoney,
  parseProject,
  parseProjectToken,
} from "../src/railway.ts";

test("each token kind goes in its own header", () => {
  assert.equal(headers("project", "t")["Project-Access-Token"], "t");
  assert.equal(headers("project", "t").Authorization, undefined);
  assert.equal(headers("bearer", "t").Authorization, "Bearer t");
});

test("a refused token is told apart from other errors", () => {
  assert.throws(() => dataOf({ errors: [{ message: "Not Authorized" }] }), AuthError);
  // What Railway answers to an account token sent as a project token, and to a project the token cannot see.
  assert.throws(() => dataOf({ errors: [{ message: "Project Token not found" }] }), AuthError);
  assert.throws(() => dataOf({ errors: [{ message: "Project not found" }] }), AuthError);
  assert.throws(() => dataOf({ errors: [{ message: "Problem processing request" }] }), (e) => !(e instanceof AuthError));
  assert.throws(() => dataOf({}), /no data/);
  assert.deepEqual(dataOf({ data: { a: 1 } }), { a: 1 });
});

test("a project token names its project and environment", () => {
  const target = parseProjectToken({
    projectToken: { projectId: "p1", environmentId: "e1", project: { name: "shop" }, environment: { name: "staging" } },
  });
  assert.deepEqual(target, { projectId: "p1", environmentId: "e1", projectName: "shop", environmentName: "staging" });
  assert.throws(() => parseProjectToken({ projectToken: null }), AuthError);
});

test("the environment is picked by name, else production, else the first", () => {
  const envs = { edges: [{ node: { id: "e0", name: "pr-12" } }, { node: { id: "e1", name: "production" } }, { node: { id: "e2", name: "Staging" } }] };
  const project = { project: { id: "p", name: "shop", environments: envs } };
  assert.equal(parseProject(project, "staging").environmentId, "e2");
  assert.equal(parseProject(project, "nope").environmentId, "e1");
  const first = { projects: { edges: [{ node: { id: "p", name: "x", environments: { edges: [{ node: { id: "e9", name: "dev" } }] } } }] } };
  assert.equal(parseProject(first, "production").environmentId, "e9");
  assert.throws(() => parseProject({ projects: { edges: [] } }, "production"), /no project/);
});

test("deploys: the latest deployment of each service", () => {
  const services = parseDeploys({
    environment: {
      serviceInstances: {
        edges: [
          { node: { serviceId: "s1", serviceName: "api", latestDeployment: { status: "BUILDING", createdAt: "2026-12-07T10:00:00.000Z" } } },
          { node: { serviceId: "s2", serviceName: "db", latestDeployment: null } },
          { node: { serviceId: "s3", serviceName: "odd", latestDeployment: { status: "SOMETHING_NEW", createdAt: "bad" } } },
          { node: { serviceName: "no id" } },
        ],
      },
    },
  });
  assert.deepEqual(services, [
    { id: "s1", name: "api", status: "BUILDING", since: Date.UTC(2026, 11, 7, 10) },
    { id: "s2", name: "db", status: undefined, since: undefined },
    { id: "s3", name: "odd", status: undefined, since: undefined },
  ]);
  assert.deepEqual(parseDeploys({ environment: null }), []);
});

test("money: usage so far and the estimate", () => {
  const usage = parseMoney({
    usage: [{ measurement: "CPU_USAGE", value: 100 }],
    estimatedUsage: [{ measurement: "CPU_USAGE", estimatedValue: 300 }],
  });
  assert.deepEqual(usage, {
    soFar: [{ measurement: "CPU_USAGE", value: 100 }],
    projected: [{ measurement: "CPU_USAGE", value: 300 }],
  });
  assert.deepEqual(parseMoney({}), { soFar: [], projected: [] });
});

test("metrics: the latest sample per service", () => {
  const loads = parseMetrics({
    metrics: [
      { measurement: "CPU_USAGE", tags: { serviceId: "s1" }, values: [{ value: 0.1 }, { value: 0.25 }] },
      { measurement: "MEMORY_USAGE_GB", tags: { serviceId: "s1" }, values: [{ value: 0.5 }] },
      { measurement: "MEMORY_USAGE_GB", tags: { serviceId: "s2" }, values: [{ value: 1.2 }] },
      { measurement: "CPU_USAGE", tags: { serviceId: "s3" }, values: [] },
    ],
  });
  assert.deepEqual([...loads], [
    ["s1", { cpu: 0.25, memGb: 0.5 }],
    ["s2", { cpu: 0, memGb: 1.2 }],
  ]);
});

test("queries stay narrow", () => {
  for (const q of [DEPLOYS_QUERY, MONEY_QUERY, METRICS_QUERY]) assert.ok(q.length < 400, q);
  assert.match(MONEY_QUERY, /estimatedUsage/);
  assert.match(METRICS_QUERY, /groupBy:\[SERVICE_ID\]/);
});
