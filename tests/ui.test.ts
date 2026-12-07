import assert from "node:assert/strict";
import { test } from "node:test";

import { demoLoads, demoServices } from "../src/demo.ts";
import { back, frame, front, type State } from "../src/ui.ts";

const NOW = Date.UTC(2026, 11, 7, 12);

function state(over: Partial<State> = {}): State {
  return {
    view: "deploys",
    services: demoServices(5_000, NOW),
    loads: demoLoads(5_000),
    cost: 18.42,
    projected: 46.9,
    budget: undefined,
    project: "acme-shop",
    environment: "production",
    demo: false,
    trouble: undefined,
    turn: 0,
    banner: undefined,
    now: NOW,
    ...over,
  };
}

const textOf = (elements: ReturnType<typeof front>, id: string) => elements.find((e) => e.id === id)?.text;

test("every frame has the same ids: no flicker between states", () => {
  const ids = (s: State) => frame(s).map((e) => e.id).sort().join(",");
  const base = ids(state());
  assert.equal(ids(state({ view: "money" })), base);
  assert.equal(ids(state({ view: "resources" })), base);
  assert.equal(ids(state({ trouble: "token", services: undefined })), base);
  assert.equal(ids(state({ banner: { kind: "derailed", name: "worker" } })), base);
  assert.equal(ids(state({ services: [] })), base);
  assert.equal(new Set(frame(state()).map((e) => e.id)).size, frame(state()).length);
});

test("deploys: the service on its way, with its stage", () => {
  const f = front(state());
  assert.equal(textOf(f, "f_line1"), "api");
  assert.equal(textOf(f, "f_line2"), "Building");
});

test("deploys: all clear when nothing needs attention", () => {
  const f = front(state({ services: demoServices(50_000, NOW) }));
  assert.equal(textOf(f, "f_line1"), "All clear");
  assert.equal(textOf(f, "f_line2"), "5 running");
});

test("money: the meter and the estimate against the budget", () => {
  assert.equal(textOf(front(state({ view: "money" })), "f_line1"), "$18.4200");
  assert.equal(textOf(front(state({ view: "money" })), "f_line2"), "~$46.9/month");
  assert.equal(textOf(front(state({ view: "money", budget: 40 })), "f_line2"), "~$46.9 of $40");
  // $7.26 of a $10 budget is amber even when the month's estimate passes the budget: the color is what is spent.
  const amber = front(state({ view: "money", cost: 7.26, projected: 10.3, budget: 10 }));
  assert.equal(textOf(amber, "f_line2"), "~$10.3 of $10");
  assert.match(String(amber.find((e) => e.id === "f_line2")?.color), /^#FFC233/);
});

test("resources: one service at a time, OK goes on", () => {
  const first = front(state({ view: "resources" }));
  const second = front(state({ view: "resources", turn: 1 }));
  assert.match(String(textOf(first, "f_line2")), /^CPU /);
  assert.notEqual(textOf(first, "f_line1"), textOf(second, "f_line1"));
});

test("a refused token says so on both displays", () => {
  const s = state({ trouble: "token", services: undefined, cost: undefined, projected: undefined });
  assert.equal(textOf(front(s), "f_line1"), "Token refused");
  assert.match(String(textOf(back(s), "b_name0")), /Token refused/);
});

test("the crash banner takes the front", () => {
  const f = front(state({ banner: { kind: "derailed", name: "worker" } }));
  assert.equal(textOf(f, "f_line1"), "worker");
  assert.equal(textOf(f, "f_line2"), "Derailed!");
  assert.equal(textOf(front(state({ banner: { kind: "derailed", name: "api", failed: true } })), "f_line2"), "Build failed");
});

test("the back board puts the problem first and says demo", () => {
  const b = back(state({ demo: true, services: demoServices(80_000, NOW) }));
  assert.match(String(textOf(b, "b_title")), /^DEMO /);
  assert.equal(textOf(b, "b_name0"), "worker");
  assert.equal(textOf(b, "b_state0"), "Crashed");
});

test("the back board keeps six rows and counts the rest", () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, name: `svc${i}`, status: "SUCCESS" as const, since: 0 }));
  const b = back(state({ services: many }));
  assert.equal(textOf(b, "b_name5"), "+4 more");
});
