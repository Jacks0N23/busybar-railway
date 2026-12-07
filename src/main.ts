/**
 * Railway Signal Box: your Railway services on the BUSY Bar, as a railway signal box.
 *
 * The wheel goes through three views on the front display: deploys (live through build and deploy, a sound and a
 * banner when one fails or a service crashes), the month's cost as a ticking taxi meter, and CPU and memory per
 * service. The back display is the board for the team: every service, problems on top.
 *
 * An independent app, not made by or affiliated with Railway Corporation.
 */
import { APP, playStock, readSettings, Screen, stopAudio } from "./bar.ts";
import { demoLoads, demoMoney, demoServices, DEMO_ENV, DEMO_PROJECT } from "./demo.ts";
import {
  alerts,
  burnPerSecond,
  dollars,
  meter,
  parseBudget,
  retryDelay,
  signalOf,
  type Load,
  type Money,
  type Service,
} from "./model.ts";
import {
  ask,
  AuthError,
  DEPLOYS_QUERY,
  FIRST_PROJECT_QUERY,
  METRICS_QUERY,
  MONEY_QUERY,
  parseDeploys,
  parseMetrics,
  parseMoney,
  parseProject,
  parseProjectToken,
  PROJECT_QUERY,
  PROJECT_TOKEN_QUERY,
  type Target,
  type TokenKind,
} from "./railway.ts";
import { frame, attention, VIEWS, type Banner, type Trouble, type ViewId } from "./ui.ts";

/** The screens are refreshed this often: the meter ticks, the train moves. Only changed elements are sent. */
const TICK_MS = 1000;
/** The front goes on to the next problem or service after this long. */
const TURN_MS = 4000;
/** How long a banner stays. */
const BANNER_MS = 5000;
/** While a deploy is on its way, its stages are read this often. */
const FAST_MS = 10_000;
const MONEY_MS = 10 * 60_000;
const METRICS_MS = 2 * 60_000;
/** The settings are read again this often: the BUSY Bar does not restart the app when they are saved. */
const SETTINGS_MS = 10_000;
/** Before this the clock is not set, and a time range for the metrics would be wrong. */
const CLOCK_SET_MS = Date.UTC(2025, 0, 1);

const SOUND_DOWN = "shared/calendar_event_starts.snd";
const SOUND_BACK = "shared/calendar_reminder_ends.snd";

type JobId = "deploys" | "money" | "metrics";

interface Job {
  dueAt: number;
  failures: number;
}

interface Options {
  readonly token: string;
  readonly project: string;
  readonly environment: string;
  readonly budget: number | undefined;
  readonly intervalMs: number;
  readonly sound: boolean;
}

function report(err: unknown): void {
  console.log(`${APP}: ${String((err as Error)?.message ?? err)}`);
}

function optionsFrom(values: Record<string, unknown> | null): Options {
  const s = (key: string): string => (typeof values?.[key] === "string" ? (values[key] as string).trim() : "");
  const seconds = Number(values?.interval ?? "30");
  return {
    token: s("token"),
    project: s("project"),
    environment: s("environment") || "production",
    budget: parseBudget(values?.budget),
    intervalMs: (Number.isFinite(seconds) && seconds >= 10 ? seconds : 30) * 1000,
    sound: typeof values?.sound === "boolean" ? values.sound : true,
  };
}

class App {
  private readonly screen = new Screen(report);
  private options: Options = optionsFrom(null);
  private settingsText = "";

  private view: ViewId = "deploys";
  private turn = 0;
  private turnAt = Date.now();
  private banner: Banner | undefined;
  private bannerUntil = 0;

  private services: Service[] | undefined;
  private loads = new Map<string, Load>();
  private money: Money | undefined;
  private trouble: Trouble = "loading";

  private demo = false;
  private demoStart = 0;
  /** In demo mode the sounds play on the first loop only. */
  private demoSounds = true;

  private kind: TokenKind | undefined;
  private target: Target | undefined;
  private readonly jobs: Record<JobId, Job> = {
    deploys: { dueAt: 0, failures: 0 },
    money: { dueAt: 0, failures: 0 },
    metrics: { dueAt: 0, failures: 0 },
  };
  /** Bumped on every new start (new settings): answers to an older one are dropped. */
  private generation = 0;
  private busy = false;
  private stopped = false;
  private playedSound = false;

  private next: ReturnType<typeof setTimeout> | undefined;
  private readonly ticker = setInterval(() => this.tick(), TICK_MS);
  private readonly settingsTimer = setInterval(() => void this.checkSettings().catch(report), SETTINGS_MS);
  private readonly unbind = listen("input", (event) => this.onInput(event));

  start(): void {
    this.draw();
    void this.checkSettings().catch(report);
  }

  /** Reads the settings; on the first read and after every change, starts over with them. */
  private async checkSettings(): Promise<void> {
    const values = await readSettings();
    if (this.stopped) return;
    const text = JSON.stringify(values ?? {});
    if (text === this.settingsText) return;
    this.settingsText = text;
    this.options = optionsFrom(values);
    this.restart();
  }

  private restart(): void {
    this.generation += 1;
    if (this.next !== undefined) clearTimeout(this.next);
    this.next = undefined;
    this.services = undefined;
    this.loads = new Map();
    this.money = undefined;
    this.kind = undefined;
    this.target = undefined;
    for (const job of Object.values(this.jobs)) {
      job.dueAt = 0;
      job.failures = 0;
    }
    this.demo = this.options.token === "";
    if (this.demo) {
      this.trouble = undefined;
      this.demoStart = Date.now();
      this.demoSounds = true;
      this.updateDemo();
    } else {
      this.trouble = "loading";
      this.plan(0);
    }
    this.draw();
  }

  // --- Demo ---

  private updateDemo(): void {
    const now = Date.now();
    const elapsed = now - this.demoStart;
    const next = demoServices(elapsed, now);
    if (elapsed > 120_000) this.demoSounds = false;
    this.notice(next, this.demoSounds);
    this.services = next;
    this.loads = demoLoads(elapsed);
    if (!this.money) this.money = demoMoney(now);
  }

  // --- Reading Railway ---

  /** Runs the job that is due, then plans the next. One request at a time: the heap is small. */
  private plan(delay: number): void {
    if (this.stopped || this.demo) return;
    if (this.next !== undefined) clearTimeout(this.next);
    this.next = setTimeout(() => {
      this.next = undefined;
      void this.run().catch(report);
    }, Math.max(0, delay));
  }

  private async run(): Promise<void> {
    if (this.busy || this.stopped || this.demo) return;
    this.busy = true;
    const generation = this.generation;
    try {
      const now = Date.now();
      let id: JobId = "deploys";
      for (const key of Object.keys(this.jobs) as JobId[]) if (this.jobs[key].dueAt < this.jobs[id].dueAt) id = key;
      if (this.jobs[id].dueAt > now) return;
      if (!this.target && id !== "deploys") id = "deploys";
      const job = this.jobs[id];
      try {
        await this.read(id, generation);
        if (generation !== this.generation) return;
        job.failures = 0;
        job.dueAt = Date.now() + this.every(id);
        if (this.trouble === "offline" || this.trouble === "loading") this.trouble = undefined;
      } catch (err) {
        if (generation !== this.generation) return;
        job.failures += 1;
        report(err);
        if (err instanceof AuthError) {
          // Nothing to do until the person changes the token: the settings check starts over then.
          this.trouble = "token";
          job.dueAt = Date.now() + 10 * 60_000;
        } else {
          // Keep what was read last; it is marked as old on the screen.
          if (id === "deploys") this.trouble = "offline";
          job.dueAt = Date.now() + retryDelay(job.failures);
        }
      }
      this.draw();
    } finally {
      this.busy = false;
      if (!this.stopped && generation === this.generation) {
        let due = Infinity;
        for (const job of Object.values(this.jobs)) due = Math.min(due, job.dueAt);
        this.plan(due - Date.now());
      }
    }
  }

  private every(id: JobId): number {
    if (id === "money") return MONEY_MS;
    if (id === "metrics") return METRICS_MS;
    const moving = (this.services ?? []).some((s) => signalOf(s.status) === "amber");
    return moving ? Math.min(FAST_MS, this.options.intervalMs) : this.options.intervalMs;
  }

  private async read(id: JobId, generation: number): Promise<void> {
    const token = this.options.token;
    if (!this.target) await this.connect(token);
    const target = this.target;
    const kind = this.kind;
    if (!target || !kind || generation !== this.generation) return;

    if (id === "deploys") {
      const services = parseDeploys(await ask(kind, token, DEPLOYS_QUERY, { e: target.environmentId }));
      if (generation !== this.generation) return;
      this.notice(services, this.options.sound);
      this.services = services;
    } else if (id === "money") {
      const usage = parseMoney(await ask(kind, token, MONEY_QUERY, { p: target.projectId }));
      if (generation !== this.generation) return;
      this.money = { soFar: dollars(usage.soFar), projected: dollars(usage.projected), at: Date.now() };
    } else {
      if (Date.now() < CLOCK_SET_MS) return;
      const start = new Date(Date.now() - 5 * 60_000).toISOString();
      const vars = { p: target.projectId, e: target.environmentId, s: start };
      const loads = parseMetrics(await ask(kind, token, METRICS_QUERY, vars));
      if (generation !== this.generation) return;
      this.loads = loads;
    }
  }

  /** Finds out what the token is and which environment to watch. */
  private async connect(token: string): Promise<void> {
    try {
      this.target = parseProjectToken(await ask("project", token, PROJECT_TOKEN_QUERY));
      this.kind = "project";
      return;
    } catch (err) {
      if (!(err instanceof AuthError)) throw err;
    }
    const project = this.options.project;
    const data = project
      ? await ask("bearer", token, PROJECT_QUERY, { id: project })
      : await ask("bearer", token, FIRST_PROJECT_QUERY);
    this.target = parseProject(data, this.options.environment);
    this.kind = "bearer";
  }

  // --- Alerts ---

  private notice(next: Service[], sound: boolean): void {
    if (!this.services) return;
    const found = alerts(this.services, next);
    if (found.length === 0) return;
    // The worst one is shown; a crash wins over a recovery.
    const alert = found.find((a) => a.kind === "derailed") ?? found[0];
    this.show({ kind: alert.kind, name: alert.service.name, failed: alert.service.status === "FAILED" });
    if (sound) {
      this.playedSound = true;
      void playStock(alert.kind === "derailed" ? SOUND_DOWN : SOUND_BACK).catch(report);
    }
    if (alert.kind === "derailed") {
      // The front goes to the deploys view, on the service that crashed.
      this.view = "deploys";
      const open = attention(next);
      const at = open.findIndex((s) => s.id === alert.service.id);
      this.turn = Math.max(0, at);
      this.turnAt = Date.now();
    }
  }

  private show(banner: Banner): void {
    this.banner = banner;
    this.bannerUntil = Date.now() + BANNER_MS;
  }

  // --- Drawing ---

  private tick(): void {
    if (this.stopped) return;
    const now = Date.now();
    if (this.demo) this.updateDemo();
    if (this.banner && now >= this.bannerUntil) this.banner = undefined;
    if (now - this.turnAt >= TURN_MS) {
      this.turn += 1;
      this.turnAt = now;
    }
    this.draw();
  }

  private draw(): void {
    if (this.stopped) return;
    const now = Date.now();
    const money = this.money;
    const target = this.target;
    this.screen.show(
      frame({
        view: this.view,
        services: this.services,
        loads: this.loads,
        cost: money ? meter(money, burnPerSecond(this.loads.values()), now) : undefined,
        projected: money?.projected,
        budget: this.options.budget,
        project: this.demo ? DEMO_PROJECT : (target?.projectName ?? ""),
        environment: this.demo ? DEMO_ENV : (target?.environmentName ?? this.options.environment),
        demo: this.demo,
        trouble: this.demo ? undefined : this.trouble,
        turn: this.turn,
        banner: this.banner,
        now,
      }),
    );
  }

  // --- Input ---

  private onInput(event: BusyInputEvent): void {
    if (this.stopped) return;
    if (this.banner && (event.key === "encoder" || event.action === "short") && event.key !== "back") {
      this.banner = undefined;
      this.draw();
      return;
    }
    if (event.key === "encoder") {
      const at = VIEWS.indexOf(this.view);
      this.view = VIEWS[(at + event.delta + VIEWS.length) % VIEWS.length];
      this.turn = 0;
      this.turnAt = Date.now();
      this.draw();
      return;
    }
    if (event.action !== "short") return;
    switch (event.key) {
      case "ok": {
        // The next problem (deploys) or service (resources), now.
        this.turn += 1;
        this.turnAt = Date.now();
        this.draw();
        break;
      }
      case "start":
        // Read everything again now.
        if (!this.demo) {
          for (const job of Object.values(this.jobs)) {
            job.dueAt = 0;
            job.failures = 0;
          }
          if (this.trouble === "token") this.target = undefined;
          this.plan(0);
        }
        break;
      case "back":
        this.stop();
        break;
    }
  }

  /** Releases every timer and the input handler: with nothing left, the app ends and the BUSY Bar takes the screen. */
  private stop(): void {
    this.stopped = true;
    if (this.next !== undefined) clearTimeout(this.next);
    clearInterval(this.ticker);
    clearInterval(this.settingsTimer);
    this.screen.close();
    if (this.playedSound) void stopAudio().catch(() => undefined);
    // Not from inside the handler that is running now: the app would end while it still runs.
    setTimeout(this.unbind, 0);
  }
}

new App().start();
