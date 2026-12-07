# Railway Signal Box

A [BUSY Bar](https://busy.app) app that shows your [Railway](https://railway.com) project as a railway signal box: deploys going through their stages, the month's cost as a ticking taxi meter, and CPU and memory per service. The back display is a board for the team, with problems on top.

An independent app, not made by or affiliated with Railway Corporation.

![Deploys: a service building](screenshots/front-4.png) ![Board](screenshots/back-3.png)

## What it shows

Every front view starts with a signal head: red on top, amber in the middle, green at the bottom. Three short dashes on the right edge say which view you are on.

- **Deploys.** All clear (green) when every service runs its latest deployment. While a service builds or deploys, the signal is amber and a train runs into the station. A failed build or a crashed service turns it red, shows a "Derailed!" banner and plays a short sound; the service stays red until it recovers, and you hear when it is back on track. With several problems the view goes through them every 4 seconds.
- **Money.** The cost of this billing period so far, ticking on at the live burn rate of your services, and Railway's estimate for the whole month. With a budget set, the signal shows how much of it is spent: green below 70 %, amber from 70 % and red from 90 %.
- **Resources.** CPU (in vCPU) and memory of one service at a time, with its number in the list.
- **Back display.** Every service: its status, CPU and memory, problems first; the month's cost and estimate in the title.

Without a token the app runs a demo with a made-up project (`DEMO` in the back display's title): a deploy and a crash every two minutes.

## How to use

| Control | What it does |
|---|---|
| Wheel turn | Goes to the next or previous view: deploys, money, resources |
| OK | Goes to the next service that needs attention (deploys) or the next service (resources); closes a banner |
| Start | Reads everything from Railway again now |
| Back | Exits the app |

## Setup

On the BUSY Bar's web page (Apps, Railway Signal Box):

| Setting | What to put there |
|---|---|
| Railway token | A **project token** (Railway: Project Settings, Tokens) watches the environment it was made for. An **account or workspace token** (Account Settings, Tokens) can read every project you can see. Empty: demo mode. |
| Project ID | Only for an account or workspace token: the project to watch (Project Settings, General). Empty: your first project. |
| Environment | Only for an account or workspace token. `production` by default. |
| Monthly budget, USD | Colors the money view: amber once 70 % is spent, red at 90 %. 0: no budget. |
| Check deploys every | 15 s, 30 s (default), 1 min or 5 min. While a deploy is on its way, every 10 s. |
| Sound on crash | On by default. |

The BUSY Bar does not restart an app when its settings are saved, so the app reads them again every 10 seconds and starts over with new ones.

### Your token on the BUSY Bar

The token is stored **in plain text** in the app's settings on the BUSY Bar. Anyone who can reach the BUSY Bar's HTTP API can read it with `GET /api/apps/settings`: over USB without a password, over Wi-Fi if the HTTP API is on, and through BUSY Cloud. The field is only hidden on the web page. Prefer a project token, which reaches only one environment of one project, and revoke it in Railway when you no longer use the app.

## How it works

The app reads Railway's public GraphQL API (`https://backboard.railway.com/graphql/v2`) and never changes anything:

- a project token goes in the `Project-Access-Token` header, other tokens in `Authorization: Bearer`; the app tries the first and falls back to the second;
- deploys: `environment.serviceInstances` with each `latestDeployment`'s status, every 30 s by default;
- money: `usage` and `estimatedUsage` of the project, every 10 minutes, priced at Railway's list prices ($20 per vCPU and $10 per GB of memory a month, $0.15 per GB of volume a month, $0.05 per GB of egress). Credits, discounts and plan fees are not taken off, so this is an estimate;
- resources: `metrics` for CPU and memory grouped by service, every 2 minutes.

One request at a time, with narrow queries to stay well inside the app's 128 KiB heap. When a request fails the app keeps what it read last, marks it as old and tries again after 30 s, doubling up to 10 minutes. A refused token shows "Token refused" until you change it.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
```

Pure logic (statuses, alerts, pricing, the demo, the API parsers) lives in `src/model.ts`, `src/railway.ts` and `src/demo.ts` and is tested with Node in `tests/`. `node tests/validate-queries.mjs` checks the queries against Railway's live schema without a token.

## License

MIT, see [LICENSE](LICENSE).
