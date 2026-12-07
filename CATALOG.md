Your Railway project on your desk, as a railway signal box. Turn the wheel to go through three views:

**Deploys.** The latest deployment of every service, live through its stages. A train runs into the station while a service builds and deploys, the signal turns green when it is live, and a failed build or a crashed service derails it: a red banner and a short sound. A crashed service stays red until it recovers, and you hear when it is back on track. OK goes to the next service that needs attention.

**Money.** What the project has cost this billing period, as a taxi meter that ticks on at the live burn rate of your services, and Railway's estimate for the whole month. Set a monthly budget and the signal turns amber once 70 % of it is spent and red at 90 %.

**Resources.** CPU and memory of each service, one at a time. OK goes to the next one.

The back display is the board for the team around you: every service with its status, CPU and memory, problems on top, and the month's cost in the title.

**Setup.** Open the BUSY Bar's web page, Apps, Railway Signal Box, and paste a Railway token:
- a project token (Project Settings, Tokens) watches the environment it was made for;
- an account or workspace token (Account Settings, Tokens) watches the project you give by its ID, or your first project, in the environment you name (production by default).

The app reads Railway's public GraphQL API and changes nothing in your account. It checks deploys every 30 seconds (every 10 while a deploy is on its way), the cost every 10 minutes, CPU and memory every 2 minutes, and backs off when Railway cannot be reached, keeping what it read last.

Without a token, the app runs a demo with a made-up project, so you can see every view first.

**Your token on the BUSY Bar.** The token is stored in plain text in the app's settings on the BUSY Bar. Anyone who can reach the BUSY Bar's HTTP API (over USB without a password, over Wi-Fi if its HTTP API is on, and through BUSY Cloud) can read it. The field is only hidden on the web page. Prefer a project token: it can read and change only one environment of one project. You can revoke it in Railway at any time.

The cost is an estimate from Railway's usage numbers at its list prices (CPU, memory, volumes, egress); credits, discounts and plan fees are not taken off.

An independent app, not made by or affiliated with Railway Corporation. Railway is a trademark of its owner.
