/**
 * What the two displays show. Pure: the app's state in, display elements out.
 *
 * The look is a railway signal box. Every front view starts with a signal head: red on top, amber in the middle,
 * green at the bottom, one lamp lit. A deploy on its way is a train running into the station; a crash derails it.
 */
import type { Element } from "./bar.ts";
import {
  ago,
  board,
  budgetSignal,
  cpuText,
  memText,
  signalOf,
  statusWord,
  usd,
  usdShort,
  type AlertKind,
  type Load,
  type Service,
  type Signal,
} from "./model.ts";

export type ViewId = "deploys" | "money" | "resources";
export const VIEWS: readonly ViewId[] = ["deploys", "money", "resources"];

/** Why there is nothing to show yet, or why the data stopped coming. */
export type Trouble = "loading" | "token" | "offline" | undefined;

export interface Banner {
  readonly kind: AlertKind;
  readonly name: string;
  readonly failed?: boolean;
}

export interface State {
  readonly view: ViewId;
  readonly services: readonly Service[] | undefined;
  readonly loads: ReadonlyMap<string, Load>;
  /** The taxi meter now and the estimate for the month, USD; undefined until read. */
  readonly cost: number | undefined;
  readonly projected: number | undefined;
  readonly budget: number | undefined;
  readonly project: string;
  readonly environment: string;
  readonly demo: boolean;
  readonly trouble: Trouble;
  /** Which problem (deploys) or service (resources) the front shows: grows with time and with OK. */
  readonly turn: number;
  readonly banner: Banner | undefined;
  readonly now: number;
}

const WHITE = "#FFFFFFFF";
const DIM = "#FFFFFF80";
const TEXT_X = 11;
const LINE_1 = 0;
const LINE_2 = 8;

const LAMP: Record<Exclude<Signal, "grey">, { on: string; off: string; text: string }> = {
  red: { on: "#FF3B30", off: "#3A1210", text: "#FF6A60FF" },
  amber: { on: "#FFB000", off: "#3A2A08", text: "#FFC233FF" },
  green: { on: "#30D158", off: "#0E3318", text: "#5BE07CFF" },
};

/** Builds an XPM2 image: one character per pixel, `colors` maps the characters to hex colors. */
function xpm(rows: readonly string[], colors: Record<string, string>): string {
  const keys = Object.keys(colors);
  const lines = [`! XPM2`, `${rows[0].length} ${rows.length} ${keys.length + 1} 1`, ". c none"];
  for (const k of keys) lines.push(`${k} c ${colors[k]}`);
  return lines.concat(rows).join("\n");
}

/** The signal head, 7×16: housing, three lamps (r, a, g), a post. */
const HEAD = [
  ".hhhhh.",
  "hhrrrhh",
  "hrrrrrh",
  "hhrrrhh",
  "hhhhhhh",
  "hhaaahh",
  "haaaaah",
  "hhaaahh",
  "hhhhhhh",
  "hhggghh",
  "hgggggh",
  "hhggghh",
  ".hhhhh.",
  "...p...",
  "...p...",
  "..ppp..",
];

const icons = new Map<string, string>();

export function signalHead(signal: Signal): string {
  const hit = icons.get(signal);
  if (hit) return hit;
  const data = xpm(HEAD, {
    h: "#2A2E33",
    p: "#55595F",
    r: signal === "red" ? LAMP.red.on : LAMP.red.off,
    a: signal === "amber" ? LAMP.amber.on : LAMP.amber.off,
    g: signal === "green" ? LAMP.green.on : LAMP.green.off,
  });
  icons.set(signal, data);
  return data;
}

/** A little train, 7×4, on its way; and the same train off the rails, tipped over. */
const TRAIN = ["..bbbbb", ".bbwbwb", "bbbbbbb", ".o...o."];
const WRECK = ["....b..", "..bbbb.", "bbwbb.o", ".bbb..o"];

function sprite(key: string, rows: readonly string[], body: string): string {
  const hit = icons.get(key);
  if (hit) return hit;
  const data = xpm(rows, { b: body, w: "#FFFFFF", o: "#888888" });
  icons.set(key, data);
  return data;
}

/** The back display's 7×7 marks: a filled disc for red, a ring for amber, a dot for green, a dash for none. */
const MARK: Record<Signal, readonly string[]> = {
  red: ["..###..", ".#####.", "#######", "#######", "#######", ".#####.", "..###.."],
  amber: ["..###..", ".#...#.", "#.....#", "#.....#", "#.....#", ".#...#.", "..###.."],
  green: [".......", ".......", "..###..", "..###..", "..###..", ".......", "......."],
  grey: [".......", ".......", ".......", ".#####.", ".......", ".......", "......."],
};

function mark(signal: Signal): string {
  const key = `m:${signal}`;
  const hit = icons.get(key);
  if (hit) return hit;
  const tone = signal === "red" || signal === "amber" ? "#FFFFFF" : "#777777";
  const data = xpm(MARK[signal].map((r) => r.replace(/#/g, "w")), { w: tone });
  icons.set(key, data);
  return data;
}

function text(id: string, value: string, x: number, y: number, color: string, extra: Record<string, unknown> = {}): Element {
  return { id, type: "text", text: value, x, y, font: "small", color, align: "top_left", ...extra };
}

/** An element that keeps its id in the frame without showing anything: no flicker between states. */
function blank(id: string): Element {
  return text(id, "", 0, 0, "#00000000");
}

function bitmap(id: string, data: string, x: number, y: number, display: "front" | "back" = "front", z = 0): Element {
  return { id, type: "xpmbitmap", data, x, y, display, align: "top_left", z_index: z };
}

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max - 1)}~` : value;
}

function textColor(signal: Signal): string {
  return signal === "grey" ? DIM : LAMP[signal].text;
}

/** Which of the three views is shown: three short dashes down the right edge. */
function pager(view: ViewId): Element[] {
  return VIEWS.map((v, i) => ({
    id: `f_page${i}`,
    type: "rectangle",
    x: 71,
    y: 2 + i * 5,
    width: 1,
    height: 3,
    fill: "solid",
    fill_colors: [v === view ? WHITE : "#FFFFFF33"],
    border_width: 0,
  }));
}

interface Card {
  signal: Signal;
  line1: string;
  color1: string;
  right?: string;
  line2: string;
  color2: string;
  /** Right of line 2: a short value (resources), a train on its way, or a wreck. */
  right2?: string;
  train?: number;
  wreck?: boolean;
}

/** The ids every front frame has, so that one state follows another without an empty frame between them. */
function card(c: Card): Element[] {
  const elements: Element[] = [
    bitmap("f_head", signalHead(c.signal), 1, 0),
    text("f_line1", c.line1, TEXT_X, LINE_1, c.color1),
    c.right ? text("f_right", c.right, 69, LINE_1, DIM, { align: "top_right" }) : blank("f_right"),
    text("f_line2", c.line2, TEXT_X, LINE_2, c.color2),
    c.right2 ? text("f_right2", c.right2, 69, LINE_2, WHITE, { align: "top_right" }) : blank("f_right2"),
  ];
  if (c.train !== undefined) {
    elements.push(
      { id: "f_track", type: "rectangle", x: 50, y: 15, width: 19, height: 1, fill: "solid", fill_colors: ["#555555FF"], border_width: 0 },
      bitmap("f_train", sprite("train", TRAIN, LAMP.amber.on), 50 + c.train, 11, "front", 1),
    );
  } else if (c.wreck) {
    elements.push(
      { id: "f_track", type: "rectangle", x: 50, y: 15, width: 19, height: 1, fill: "solid", fill_colors: ["#555555FF"], border_width: 0 },
      bitmap("f_train", sprite("wreck", WRECK, LAMP.red.on), 60, 11, "front", 1),
    );
  } else {
    elements.push(
      { id: "f_track", type: "rectangle", x: 0, y: 0, width: 1, height: 1, fill: "solid", fill_colors: ["#00000000"], border_width: 0 },
      bitmap("f_train", sprite("none", ["."], "#000000"), 0, 0),
    );
  }
  return elements;
}

/** The problems and trains on their way, worst first. */
export function attention(services: readonly Service[]): Service[] {
  return board(services).filter((s) => {
    const signal = signalOf(s.status);
    return signal === "red" || signal === "amber";
  });
}

function troubleCard(trouble: Trouble, demo: boolean): Card | undefined {
  if (demo) return undefined;
  if (trouble === "token") return { signal: "red", line1: "Token refused", color1: WHITE, line2: "See web page", color2: DIM };
  if (trouble === "loading") return { signal: "grey", line1: "Railway", color1: WHITE, line2: "Connecting...", color2: DIM };
  return undefined;
}

function deploysCard(s: State): Card {
  const services = s.services ?? [];
  if (s.trouble === "offline" && !s.services) {
    return { signal: "grey", line1: "No signal", color1: WHITE, line2: "Retrying...", color2: DIM };
  }
  const open = attention(services);
  if (open.length === 0) {
    const running = services.filter((x) => signalOf(x.status) === "green").length;
    return {
      signal: services.length === 0 ? "grey" : "green",
      line1: services.length === 0 ? "No services" : "All clear",
      color1: WHITE,
      right: s.trouble === "offline" ? "old" : undefined,
      line2: services.length === 0 ? clip(s.environment, 13) : `${running} running`,
      color2: DIM,
    };
  }
  const service = open[s.turn % open.length];
  const signal = signalOf(service.status);
  const since = service.since !== undefined ? ago(s.now - service.since) : undefined;
  const c: Card = {
    signal,
    line1: clip(service.name, 10),
    color1: WHITE,
    right: s.trouble === "offline" ? "old" : since,
    line2: statusWord(service.status),
    color2: textColor(signal),
  };
  if (signal === "amber") c.train = Math.floor(s.now / 1000) % 13;
  else c.wreck = true;
  if (c.line2.length > 9) c.line2 = clip(c.line2, 9);
  return c;
}

function moneyCard(s: State): Card {
  if (s.cost === undefined || s.projected === undefined) {
    return { signal: "grey", line1: "Month cost", color1: WHITE, line2: s.trouble === "offline" ? "No signal" : "Reading...", color2: DIM };
  }
  const budget = s.budget;
  const signal: Signal = budgetSignal(s.cost, budget);
  return {
    signal,
    line1: usd(s.cost),
    color1: WHITE,
    line2: budget !== undefined ? `~${usdShort(s.projected)} of ${usdShort(budget)}` : `~${usdShort(s.projected)}/month`,
    color2: signal === "grey" ? DIM : textColor(signal),
  };
}

/** The services the resources view goes through: the ones with a sample, busiest signal first. */
export function measured(services: readonly Service[], loads: ReadonlyMap<string, Load>): Service[] {
  return board(services).filter((x) => loads.has(x.id));
}

function resourcesCard(s: State): Card {
  const list = measured(s.services ?? [], s.loads);
  if (list.length === 0) {
    return { signal: "grey", line1: "CPU / RAM", color1: WHITE, line2: s.trouble === "offline" ? "No signal" : "Reading...", color2: DIM };
  }
  const index = s.turn % list.length;
  const service = list[index];
  const load = s.loads.get(service.id) ?? { cpu: 0, memGb: 0 };
  return {
    signal: signalOf(service.status),
    line1: clip(service.name, 10),
    color1: WHITE,
    right: `${index + 1}/${list.length}`,
    line2: `CPU ${cpuText(load.cpu)}`,
    color2: WHITE,
    right2: memText(load.memGb),
  };
}

/** A banner takes the whole front: the same ids as a card, on a colored veil. */
function bannerCard(b: Banner): Card {
  const signal: Signal = b.kind === "derailed" ? "red" : "green";
  const line2 = b.kind === "recovered" ? "Back on track" : b.failed ? "Build failed" : "Derailed!";
  return { signal, line1: clip(b.name, 13), color1: WHITE, line2, color2: WHITE, wreck: b.kind === "derailed" && !b.failed };
}

const VEIL: Record<Banner["kind"], string> = { derailed: "#5A0E10FF", recovered: "#0B3A1AFF" };

export function front(s: State): Element[] {
  const c = s.banner
    ? bannerCard(s.banner)
    : (troubleCard(s.trouble, s.demo) ??
      (s.view === "deploys" ? deploysCard(s) : s.view === "money" ? moneyCard(s) : resourcesCard(s)));
  // The veil keeps its id when there is no banner, as a transparent pixel: one request either way.
  const veil: Element = s.banner
    ? { id: "f_veil", type: "rectangle", x: 9, y: 0, width: 63, height: 16, fill: "solid", fill_colors: [VEIL[s.banner.kind]], border_width: 0 }
    : { id: "f_veil", type: "rectangle", x: 0, y: 0, width: 1, height: 1, fill: "solid", fill_colors: ["#00000000"], border_width: 0 };
  return [veil, ...card(c), ...pager(s.view)];
}

// --- Back display: 160×80 in grays; the right 12 px belong to the firmware's status bar. ---

const BACK_W = 148;
const ROWS = 6;
const ROW_H = 11;

function backText(id: string, value: string, x: number, y: number, color: string, right = false): Element {
  return { ...text(id, value, x, y, color, right ? { align: "top_right" } : {}), display: "back" };
}

export function back(s: State): Element[] {
  let money = "";
  if (s.cost !== undefined && s.projected !== undefined) {
    money = `$${s.cost.toFixed(2)} ~${usdShort(s.projected)}${s.budget !== undefined ? ` of ${usdShort(s.budget)}` : "/mo"}`;
  }
  // About 5 px a character: the project's name gets what the money leaves of the 144 px row.
  const titleRoom = Math.max(6, 28 - money.length);
  const title = s.demo ? `DEMO ${clip(s.project, titleRoom - 5)}` : clip(s.project || "Railway", titleRoom);
  const elements: Element[] = [
    backText("b_title", title, 2, 1, "#AAAAAAFF"),
    backText("b_money", money, BACK_W - 2, 1, s.cost !== undefined && budgetSignal(s.cost, s.budget) === "red" ? WHITE : "#AAAAAAFF", true),
    { id: "b_rule", type: "rectangle", display: "back", x: 2, y: 11, width: BACK_W - 4, height: 1, fill: "solid", fill_colors: ["#444444FF"], border_width: 0 },
  ];

  interface Row { signal: Signal | undefined; name: string; state: string; load: string; loud: boolean }
  const rows: Row[] = [];
  const list = board(s.services ?? []);
  if (!s.services) {
    const line = s.trouble === "token" ? "Token refused: see the web page" : s.trouble === "offline" ? "No signal, retrying" : "Connecting to Railway...";
    rows.push({ signal: undefined, name: line, state: "", load: "", loud: false });
  } else if (list.length === 0) {
    rows.push({ signal: undefined, name: `No services in ${s.environment}`, state: "", load: "", loud: false });
  }
  const room = list.length > ROWS ? ROWS - 1 : ROWS;
  for (const service of list.slice(0, room)) {
    const signal = signalOf(service.status);
    const load = s.loads.get(service.id);
    rows.push({
      signal,
      name: clip(service.name, 13),
      state: clip(statusWord(service.status), 9),
      load: load && (load.cpu > 0 || load.memGb > 0) ? `${cpuText(load.cpu)} ${memText(load.memGb)}` : "",
      loud: signal === "red" || signal === "amber",
    });
  }
  if (list.length > room) rows.push({ signal: undefined, name: `+${list.length - room} more`, state: "", load: "", loud: false });

  for (let i = 0; i < ROWS; i++) {
    const y = 14 + i * ROW_H;
    const row = rows[i];
    elements.push(
      row?.signal ? bitmap(`b_mark${i}`, mark(row.signal), 2, y + 1, "back") : bitmap(`b_mark${i}`, sprite("none", ["."], "#000000"), 0, 0, "back"),
      backText(`b_name${i}`, row?.name ?? "", 12, y, row?.loud ? WHITE : "#AAAAAAFF"),
      backText(`b_state${i}`, row?.state ?? "", 70, y, row?.loud ? WHITE : "#777777FF"),
      backText(`b_load${i}`, row?.load ?? "", BACK_W - 2, y, "#777777FF", true),
    );
  }
  return elements;
}

export function frame(s: State): Element[] {
  return [...front(s), ...back(s)];
}
