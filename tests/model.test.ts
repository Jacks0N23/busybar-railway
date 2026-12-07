import assert from "node:assert/strict";
import { test } from "node:test";

import { demoLoads, demoServices, DEMO_LOOP_MS } from "../src/demo.ts";
import {
  ago,
  alerts,
  board,
  budgetSignal,
  burnPerSecond,
  cpuText,
  dollars,
  memText,
  meter,
  parseBudget,
  retryDelay,
  signalOf,
  statusWord,
  usd,
  usdShort,
  type Service,
} from "../src/model.ts";

const svc = (id: string, status: Service["status"], name = id): Service => ({ id, name, status, since: 0 });

test("signals follow the deployment stages", () => {
  assert.equal(signalOf("BUILDING"), "amber");
  assert.equal(signalOf("DEPLOYING"), "amber");
  assert.equal(signalOf("QUEUED"), "amber");
  assert.equal(signalOf("SUCCESS"), "green");
  assert.equal(signalOf("CRASHED"), "red");
  assert.equal(signalOf("FAILED"), "red");
  assert.equal(signalOf("SLEEPING"), "grey");
  assert.equal(signalOf("REMOVED"), "grey");
  assert.equal(signalOf(undefined), "grey");
});

test("the board puts problems on top, then trains on their way", () => {
  const order = board([svc("a", "SUCCESS"), svc("b", "BUILDING"), svc("c", "CRASHED"), svc("d", "SLEEPING")]);
  assert.deepEqual(order.map((s) => s.id), ["c", "b", "a", "d"]);
});

test("a crash raises one alert, and recovery another", () => {
  const before = [svc("api", "SUCCESS"), svc("web", "DEPLOYING")];
  const crashed = [svc("api", "CRASHED"), svc("web", "FAILED")];
  assert.deepEqual(alerts(before, crashed).map((a) => `${a.kind}:${a.service.id}`), ["derailed:api", "derailed:web"]);
  // Still red: no new alert. A crashed service stays red until it recovers.
  assert.deepEqual(alerts(crashed, crashed), []);
  const back = [svc("api", "SUCCESS"), svc("web", "BUILDING")];
  assert.deepEqual(alerts(crashed, back).map((a) => `${a.kind}:${a.service.id}`), ["recovered:api"]);
});

test("what was already true at launch is not news", () => {
  assert.deepEqual(alerts([], [svc("api", "CRASHED")]), []);
  assert.deepEqual(alerts([svc("x", "SUCCESS")], [svc("x", "SUCCESS"), svc("new", "FAILED")]), []);
});

test("a normal deploy raises nothing", () => {
  const steps: Service["status"][] = ["SUCCESS", "BUILDING", "DEPLOYING", "SUCCESS"];
  for (let i = 1; i < steps.length; i++) assert.deepEqual(alerts([svc("a", steps[i - 1])], [svc("a", steps[i])]), []);
});

test("short words and times", () => {
  assert.equal(statusWord("NEEDS_APPROVAL"), "Needs OK");
  assert.equal(statusWord("CRASHED"), "Crashed");
  assert.equal(statusWord(undefined), "No deploys");
  assert.equal(ago(45_000), "45s");
  assert.equal(ago(12 * 60_000), "12m");
  assert.equal(ago(3 * 3600_000), "3h");
  assert.equal(ago(50 * 3600_000), "2d");
  assert.equal(ago(-5), "0s");
});

test("usage is priced at Railway's list prices", () => {
  // A month of one vCPU and one GB of memory: 43,200 minutes each.
  const month = dollars([
    { measurement: "CPU_USAGE", value: 43_200 },
    { measurement: "MEMORY_USAGE_GB", value: 43_200 },
  ]);
  assert.ok(Math.abs(month - 30) < 0.05, `got ${month}`);
  assert.equal(dollars([{ measurement: "NETWORK_TX_GB", value: 10 }]), 0.5);
  assert.equal(dollars([{ measurement: "UNKNOWN", value: 99 }, { measurement: "CPU_USAGE", value: NaN }]), 0);
});

test("the taxi meter runs on at the burn rate, for an hour at most", () => {
  const rate = burnPerSecond([{ cpu: 1, memGb: 1 }]);
  assert.ok(Math.abs(rate * 60 - 0.000694) < 1e-9);
  const money = { soFar: 10, projected: 30, at: 1_000_000 };
  assert.equal(meter(money, 0.001, 1_000_000), 10);
  assert.equal(meter(money, 0.001, 1_010_000), 10.01);
  assert.equal(meter(money, 0.001, 1_000_000 + 5 * 3600_000), 13.6);
  assert.equal(meter(money, 0.001, 0), 10);
});

test("money and load fit the front display", () => {
  assert.equal(usd(18.42719), "$18.4272");
  assert.equal(usd(123.4567), "$123.457");
  assert.equal(usd(1234.567), "$1234.57");
  assert.equal(usd(-1), "$0.0000");
  assert.equal(usdShort(46.9), "$46.9");
  assert.equal(usdShort(10), "$10");
  assert.equal(usdShort(412.4), "$412");
  assert.equal(usdShort(1250), "$1.3k");
  assert.equal(cpuText(0.64), ".64");
  assert.equal(cpuText(2.345), "2.3");
  assert.equal(cpuText(12.4), "12");
  assert.equal(memText(0.5), "512M");
  assert.equal(memText(1.5), "1.5G");
});

test("the money signal follows what is spent: amber from 70 %, red from 90 %", () => {
  assert.equal(budgetSignal(6.99, 10), "green");
  assert.equal(budgetSignal(7, 10), "amber");
  assert.equal(budgetSignal(8.99, 10), "amber");
  assert.equal(budgetSignal(9, 10), "red");
  assert.equal(budgetSignal(12, 10), "red");
  assert.equal(budgetSignal(5, undefined), "grey");
});

test("budget from the settings", () => {
  assert.equal(parseBudget(50), 50);
  assert.equal(parseBudget("$1,200"), 1200);
  assert.equal(parseBudget(0), undefined);
  assert.equal(parseBudget(""), undefined);
  assert.equal(parseBudget("lots"), undefined);
});

test("errors back off from 30 seconds to 10 minutes", () => {
  assert.equal(retryDelay(1), 30_000);
  assert.equal(retryDelay(2), 60_000);
  assert.equal(retryDelay(3), 120_000);
  assert.equal(retryDelay(20), 600_000);
});

test("the demo runs a deploy and a crash every loop", () => {
  const now = 10_000_000;
  const at = (ms: number) => Object.fromEntries(demoServices(ms, now).map((s) => [s.name, s.status]));
  assert.equal(at(5_000).api, "BUILDING");
  assert.equal(at(30_000).api, "DEPLOYING");
  assert.equal(at(50_000).api, "SUCCESS");
  assert.equal(at(80_000).worker, "CRASHED");
  assert.equal(at(110_000).worker, "SUCCESS");
  assert.equal(at(DEMO_LOOP_MS + 5_000).api, "BUILDING");
  // Exactly one crash alert and one recovery in a loop, second by second.
  const kinds: string[] = [];
  for (let t = 1000; t < DEMO_LOOP_MS; t += 1000) {
    for (const a of alerts(demoServices(t - 1000, now), demoServices(t, now))) kinds.push(`${a.kind}:${a.service.name}`);
  }
  assert.deepEqual(kinds, ["derailed:worker", "recovered:worker"]);
  assert.equal(demoLoads(0).size, demoServices(0, now).length);
});
