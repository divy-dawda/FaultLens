# FaultLens

[Interactive demo](https://divy-dawda.github.io/FaultLens/#demo) · [Documentation](https://divy-dawda.github.io/FaultLens/docs/)

[![Checks](https://github.com/divy-dawda/FaultLens/actions/workflows/checks.yml/badge.svg)](https://github.com/divy-dawda/FaultLens/actions/workflows/checks.yml)

FaultLens is a self-hosted distributed request debugger. The React dashboard shows a service map, request metrics, live trace waterfalls, incident evidence and downloadable Markdown reports. The Node server runs a small demo store and can separately receive traces from your application.

## Start locally

Use Node.js 22.14 or newer and npm.

```sh
git clone https://github.com/divy-dawda/FaultLens.git
cd FaultLens
npm ci
npm run build
npm start
```

Open the [homepage and interactive demo](http://127.0.0.1:4173/), [documentation](http://127.0.0.1:4173/docs) or [workspace](http://127.0.0.1:4173/app). The public demo uses browser-only samples and never reads project data. Stop the process with Ctrl+C. To change the port, set the PORT environment variable. For frontend development use `npm run dev` instead of the build and start commands, then refresh the page after edits. Restart after changing the backend.

Alternatively, with Docker Compose installed, run `docker compose up --build`. The Compose configuration publishes port 4173 on loopback only.

To keep the Node workspace open alongside a separate Docker workspace, run the following in PowerShell. Use [localhost for Docker](http://localhost:4174/app) and [127.0.0.1 for Node](http://127.0.0.1:4173/app) to keep session cookies separate. Docker stores its own accounts and projects in a named volume. Stop the Docker workspace with `docker compose down` to retain that volume.

```powershell
$env:FAULTLENS_LOCAL_PORT = '4174'
docker compose up --build -d --wait
npm run smoke -- http://localhost:4174
```

## Automatic dependency discovery

Open **Projects → Connect → Node SDK** to configure the [FaultLens SDK on npm](https://www.npmjs.com/package/faultlens-node).
Set `FAULTLENS_SERVICE_NAME`, `FAULTLENS_ENDPOINT` and `FAULTLENS_KEY` in the backend's private
`.env` file. Use the same project key across related services and a distinct name per service.

```sh
npm install faultlens-node
node --env-file=.env --import faultlens-node/register server.js
```

Replace server.js with your entry file. Use only one connector. Supported Node drivers produce spans
for databases, caches, queues, gRPC and HTTP. FaultLens also accepts OTLP/HTTP protobuf and JSON from other
instrumented runtimes. [Discovery guide](https://divy-dawda.github.io/FaultLens/docs/discovery/)

The connector exports public API hostnames by default. Set `FAULTLENS_API_HOSTS` to an exact
comma-separated list to group unlisted hosts. The Dependencies dashboard shows calls, errors,
latency and upstream callers in the selected time window. Incident evidence uses each operation's
baseline and merges overlapping intervals from repeated calls under one caller.

### SDK releases

Only the separately versioned [Node SDK](packages/node) is published to npm. The dashboard remains private.
Run `npm run sdk:pack` to produce the archive and standalone compatibility download.
The build checks the file list and CI installs the archive in a separate consumer project.
Use a new version for changed releases. Test publication with
`npm publish ./public/faultlens-node-<version>.tgz --dry-run --access public` using the new version.
For the first release, use `npm install faultlens-node@0.1.0`.

### GitHub code-level investigation

In a private project, use **Settings → GitHub repositories** to link a service name to its repository. Install the source-enabled SDK archive on Node.js 22.15+ with `npm install https://faultlens-production.up.railway.app/faultlens-node-0.2.0.tgz`. Set `FAULTLENS_SOURCE_ROOT` to the runtime repository root and `FAULTLENS_COMMIT_SHA` to the deployed commit. Keep the normal preload. For handled exceptions call `recordError(error)` from `faultlens-node` in an active request. [Setup for Node.js and other OpenTelemetry services](https://divy-dawda.github.io/FaultLens/docs/github/)

In **Incidents → Investigate → Code**, review the recorded frame and open its pinned GitHub permalink. Optional public previews fetch source and file history directly from GitHub in the browser. Private links rely on the viewer’s GitHub access. Source collection adds stack inspection overhead. Check the reported revision, source maps and file path before drawing conclusions. Reports can include relative paths, function names and repository URLs.

### Lightweight Express alternative

Use **Projects → Connect → Express** to download the [Node.js connector](public/faultlens-express.mjs).
Replace the earlier request middleware and use the existing server-side `FAULTLENS_KEY`.
Pass your Mongoose connection and enable `monitorCommands: true` when connecting. Cloudinary API
requests and other outbound HTTP hosts are detected automatically. Set `apiHosts` to restrict
this connector to Cloudinary plus the listed hosts.
See the [Express guide](https://divy-dawda.github.io/FaultLens/docs/express/) for configuration and limits.

Each completed request produces one OTLP JSON batch with linked client spans. The overview counts
requests once. Dependency cards count individual calls, including failures handled by the app.
The receiver also recognizes OTLP client spans with MongoDB database attributes or Cloudinary
server addresses. Use HTTP method and `peer.service` for other named external APIs.

## Hosted demo and application

GitHub Pages publishes the landing page, browser demo and guides. The static build has no database access. To link it to a running workspace, set the Actions repository variable `FAULTLENS_WORKSPACE_URL` to the verified HTTPS origin without a trailing slash and rerun **Public website**. The default static build links to self-hosting instructions.

### Registration

To let anyone sign up, set `FAULTLENS_REGISTRATION=open` on the server and redeploy. Share `/app?signup=1` on your HTTPS domain. New users go directly to **Projects**. Only the signed-in owner can view a private project through the app. The demo store is shared.

Production defaults to `invite`. Generate a private `FAULTLENS_SIGNUP_CODE` with `openssl rand -hex 32` for this mode. Open mode ignores any existing code. Switching modes keeps existing accounts, sessions, projects and keys. Local development defaults to open unless a code is configured.

Public production servers limit each account to five projects and each project to five active keys. Each minute, up to five signup attempts that reach password hashing are allowed per client address. Private ingestion allows 1,000 spans per project and 3,000 total per minute. For HTTP 429, follow `Retry-After` and reduce sampling or batch size. These in-memory limits reset on restart. Monitor hosting usage and available storage.

### Email verification and password recovery

For verified signup, configure a [Brevo Free](https://help.brevo.com/hc/en-us/articles/208589409-About-Brevo-s-pricing-plans) account with transactional sending enabled. [Verify a sender](https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email) and create a dedicated API key. Check deliverability before relying on a free mailbox as your sender. Brevo may rewrite the sender domain.

Set both variables together under Railway **FaultLens → Variables**, or in the production Compose `.env` file. Deploy once after adding both.

- `BREVO_API_KEY` is a private Brevo API key. Keep it out of Git, client builds, screenshots and chat.
- `FAULTLENS_EMAIL_FROM` is the verified sender address.

FaultLens uses the [HTTPS API](https://developers.brevo.com/docs/send-a-transactional-email). The provider receives the recipient address and code. Check `/api/workspace` for `"emailVerification":true`, then test signup and password reset with a mailbox you control. Check Brevo's transactional logs and spam folder if delivery fails. No codes are returned by FaultLens or printed to its logs.

New accounts require a six-digit email code before creation. Existing users must sign in with their password and verify once before using recovery. Their old sessions stop working. An unverified address alone cannot claim an existing project. Password resets invalidate all account sessions and preserve projects and ingestion keys.

Codes expire in ten minutes, after five incorrect attempts, on use, on resend or on server restart. Resends require a 60-second wait. Each address can request five codes per purpose per hour. A client address may request ten codes per ten minutes. The database limits delivery attempts to 250 per rolling 24 hours across restarts. This budget is local to one installation. Keep the provider on its free plan and account for any other senders using its quota.

Fresh installations without either variable retain password-only signup and have no email recovery. After enabling email, restore both variables with any database backup. The server refuses to start with partial settings or if email configuration disappears after activation. Store credentials separately from database backups.

### Delete an account

Open **My account → Delete account**. Confirm the signed-in email and current password, then choose **Permanently delete account**. Stop exporters using the old keys. Registration with the same email creates a new account with no previous history.

The server removes the session owner's credentials, verification record, sessions, projects, ingestion keys, traces, incidents, replay data and detector baselines in one SQLite transaction. It also invalidates pending email codes, evicts private monitors and disconnects live streams. The shared demo, anonymous sending budget and other accounts stay intact.

This deletes active application records. Existing backups, exported reports, inbox messages and provider logs have separate retention. Operators should expire old backups and avoid restoring deleted accounts when recovering a database.

### Railway with persistent storage

1. Use one service on a [free workspace](https://docs.railway.com/pricing/free-plan). Select the repository's Dockerfile and attach a volume at `/app/data`. Keep a single replica. Generate the Railway public domain with target port 4173.
2. Set `PORT=4173`, `RAILWAY_RUN_UID=0` and choose a registration mode as described above. Keep any invite code in Railway service variables. Railway mounts the volume as root. The server sets directory ownership, drops privileges to the node user and then opens SQLite. Startup requires the volume and an HTTPS domain.
3. Deploy and check `/api/health`. Run `npm run smoke -- https://YOUR_HOST` from a checkout, adding `--open` for public signup. Test registration, ingestion and replay, then check that the project persists after redeploying.

Idle free services can sleep and usage limits can pause the service. Keep an eye on disk space and take backups off the volume. On Railway the demo generates new requests only while a client is viewing the demo store. Private project ingestion works independently. To rehearse the Railway startup and volume checks locally run `npm run verify:docker -- --railway`.

## Deploy to a server

Use one Linux host with Docker Engine, the Compose plugin and persistent storage. Keep the default local Compose setup and the development server on loopback. Production uses a separate Compose project and starts with an empty volume. Running it will not upload your local data.

1. Point a DNS hostname to the host and allow TCP ports 80 and 443. Copy the source tree without `data/`, local secrets or build output.
2. Copy `.env.example` to `.env` with permissions restricted to the operator. Set `FAULTLENS_DOMAIN` to the lowercase hostname alone. Choose a registration mode as described above. Keep secrets out of version control and shared terminal output.
3. Run the following from the source directory.

```sh
docker compose -f compose.production.yaml config --quiet
docker compose -f compose.production.yaml up --build -d
docker compose -f compose.production.yaml ps
docker compose -f compose.production.yaml logs --tail 50 faultlens caddy
```

Only Caddy publishes ports. It manages [automatic HTTPS](https://caddyserver.com/docs/automatic-https) and [proxies HTTP and WebSockets](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy). Compose sets `FAULTLENS_ORIGIN` from the domain and enables `FAULTLENS_PRODUCTION=true`. Keep the domain, certificate storage and database volumes available across restarts. Never run multiple app replicas against the same SQLite file. Static-only hosting cannot run the receiver or workspace.

### Verify a release

Run `npm run verify:docker` with Docker and a recent Compose plugin installed. It builds a disposable deployment on a random loopback port, trusts its local Caddy certificate only for the test, and checks sign-up, OTLP ingestion, secure WebSockets, backups and persistence across container replacement. It removes the temporary project and its volumes afterward. Public DNS and certificate issuance still need verification on the host.

- Check `https://YOUR_HOST/api/health` for HTTP 200 and `{"ready":true}`. From a machine with the source and Node installed, run `npm run smoke -- https://YOUR_HOST` with the actual hostname and append `--open` for public registration. This checks the public pages, sitemap, assets, account gate configuration and private file exclusions without signing in.
- Try the public demo and docs in a private window. Confirm the registration form matches the selected mode. Register, create a private project, send a test trace and confirm live updates. Restart the app container and verify the project persists.
- In invite mode, give the registration code only to trusted users. To rotate it, change `.env` and run `docker compose -f compose.production.yaml up -d`. Rotation leaves existing accounts and sessions intact.
- Check resource use, disk space and backups regularly. The built-in authentication limiter sees a shared client address behind Caddy. Apply per-client rate limits at your ingress before opening access to a wider audience.

### Back up and roll back

Run `npm run backup` for local Node, or use the following for production. Substitute the exact filename printed by the first command.

```sh
docker compose -f compose.production.yaml exec -T faultlens npm run backup
docker compose -f compose.production.yaml cp faultlens:/app/data/backups/FILE.sqlite ./FILE.sqlite
```

The script takes an SQLite snapshot and runs a consistency check. Keep encrypted, access-controlled copies off the server. Monitor backup disk usage and test a restore on a separate instance. Before upgrading, record the previous revision and take a backup. To roll back, stop the app, preserve the current volume including WAL and SHM files, and run the previous build with a fresh data volume containing the verified snapshot as `/app/data/faultlens.sqlite`, writable by the container's `node` user. Recheck readiness and projects. Restoring can reactivate keys and sessions from the backup. Review them before reopening access.

## Accounts and projects

1. Choose **Get started** on the homepage. Use an email address and a unique password of 12–256 characters. Registration is local to this installation. When prompted, enter the code sent to your email. Use **Forgot password?** to reset a verified account.
2. Select **Create project** and name the application or environment. Save the ingestion key while the connection guide is open. You can also explore **Demo store**, a shared sandbox available to every signed-in account.
3. Choose **Environment**, **Node.js** or **Collector** for a ready-to-copy example. **Send test trace** submits a two-service sample through the project endpoint. The guide distinguishes that sample from a trace sent by an application.
4. Click **Open dashboard**. The service map should show `sample-gateway` and `sample-api` after the test. The test counts toward project traffic until it leaves the observation window.
5. Use **Projects** to compare request counts, error rates, open incidents and latest trace times across your projects. This view refreshes every eight seconds. Switch projects in the top bar. Open the account menu at the bottom of the sidebar to sign out.

### Access and keys

Each project has one owner. The server checks the session and project owner before opening a live feed. Traces, incident IDs, replays and learned baselines are scoped to the project. The demo is intentionally shared across accounts and changes to its fault scenario affect all demo viewers. Only demo services can receive injected faults.

Use **Projects → Connect → Manage keys** to generate another key, update the exporter and revoke the old key. Key values are only returned when created. Lost keys cannot be retrieved. A key grants ingestion access to one project and cannot open a dashboard. Keep it out of client-side code, Git and shared logs.

Account passwords use salted scrypt hashes. SQLite stores digests of session tokens and ingestion keys. Session cookies are HTTP-only with SameSite Strict and expire after seven days. Signing out revokes the current browser session. The local server limits failed sign-in and registration attempts per client address.

## Investigate a failure

1. Open **Demo store**. The first launch starts with Payments returning HTTP 503. On subsequent launches the last scenario is restored. If the system is healthy, use **Inject fault** to start a scenario.
2. Follow the highlighted dependencies in **Service map**, then select **Investigate incident** to see the failing trace.
3. Select **Restore system**. Watch for recovery after three healthy observations. Windowed metrics can still include earlier errors.
4. Select **Subtle cache slowdown** under **Inject fault** after Redis has learned its baseline. Inspect the median, alert threshold and recorded latency. Other scenarios include a slow cache, payment outage and database timeout. Only one scenario runs at a time.
5. Open **Reports** to download an incident as Markdown. Use **Live** in the top bar to pause or resume dashboard updates.

The seven HTTP listeners run inside one Node process. The gateway generates requests to Products, Orders and Users. They call simulated Redis, Payments and PostgreSQL endpoints. Each listener emits OpenTelemetry server spans with propagated trace context. The simulated failure affects actual HTTP responses or delays. No real cache, database, payments or external customers are involved.

On first launch, the demo seeds 30 minutes of synthetic history for the trend charts. The detector only considers live traces. The map uses 10-second P95 latency to react quickly. Cards compare the selected window to the preceding window. Error rate changes use percentage points. The Logs page displays events derived from trace spans.

## Connect your application

Create or select a private project and open **Connect app**. Choose Python, Java, Go or OTLP for other instrumented services. Use the Environment settings on your hosting provider, or run the PowerShell or Bash snippet in the same shell that starts your service. The shell snippets prompt for your key. [Language setup and examples](https://divy-dawda.github.io/FaultLens/docs/languages/)

For a local instance, configure an OTLP/HTTP trace exporter as shown below. For a hosted instance, use the HTTPS endpoint in Connect app. Keep the ingestion key out of source control. These settings turn off separate log and metric exports.

```dotenv
OTEL_SERVICE_NAME=checkout
OTEL_EXPORTER_OTLP_TRACES_HEADERS=x-faultlens-key=YOUR_INGESTION_KEY
OTEL_EXPORTER_OTLP_TRACES_PROTOCOL=http/protobuf
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://127.0.0.1:4173/v1/traces
OTEL_TRACES_EXPORTER=otlp
OTEL_METRICS_EXPORTER=none
OTEL_LOGS_EXPORTER=none
```

Instrument each service with a distinct service name and propagate W3C trace context. Export spans with error status for failures. The key selects the project. An unkeyed export receives HTTP 401. Pre-upgrade unowned local records are not assigned to a new account automatically. The fault lab only controls demo services.

Review what the agent transmits before connecting real traffic. Use SDK or Collector redaction for sensitive attributes, URLs, statements and exceptions. FaultLens stores service and span names. Use low-cardinality names without personal data.

The [language integration check](.github/workflows/checks.yml) runs a Python Flask request against a Java HTTP service that returns 503, verifies their shared trace in an in-memory project, then checks the Go example. These runtimes are only needed to run the relevant examples and integration checks.

## AI-assisted root cause analysis

Open **Incidents → Investigate → AI analysis** to review a hypothesis, what to check, a proposed fix and how to verify recovery. **Trace & evidence** shows the triggering request. The same analysis appears in Markdown reports. [Walkthrough](https://divy-dawda.github.io/FaultLens/docs/analysis/)

The detector selects a span. A local weighted three-nearest-neighbors classifier matches it to labeled examples in `src/runbooks.js`. It compares binary term-frequency vectors weighted by inverse document frequency using cosine similarity. Weak or ambiguous matches fall back to evidence collection. Suggested actions come from the matched guide. The model needs no paid API, sends no telemetry to an AI service and cannot apply changes. Treat matches as hypotheses. The history count compares earlier retained incidents for the same service, operation and type in the selected project.

## Incident alerts

Open a private project and select **Incidents → Alert settings**. Choose the verified owner’s email, a Slack incoming webhook or a Discord webhook. Select incident types, minimum affected requests and minimum latency at detection. Save, then use **Send test** to check a destination you control. All channels start disabled. [Setup guide and limits](https://divy-dawda.github.io/FaultLens/docs/alerts/)

Alerts run on the server while the dashboard is closed. SQLite commits pending deliveries with incident updates. Recovery waits until the opening alert succeeds. Delivery can repeat after an ambiguous network failure. Tests and retries count toward the limits. Email alerts share the existing Brevo sender, with up to 10 attempts per project and 40 across the installation per rolling day. They stop once total email attempts reach 200 to protect the authentication budget.

Webhook URLs are encrypted with a key generated beside the database on first use. Back up `<database>.alerts.key` privately and separately from the SQLite backup. Restore it on the same persistent volume or replace the saved webhooks after restoring. Removing a channel cancels queued deliveries and clears its history. Account deletion removes the project’s alert settings and deliveries. Providers may retain delivered messages.

## Incident replay

Go to [Incidents](http://127.0.0.1:4173/app#incidents) and select **Replay**. The recorded request path highlights the services that have reported a response at each event. Use the timeline, previous and next buttons, position slider or playback controls (0.5× to 4×). Playback advances by event, with recorded timestamps shown to the millisecond. Replaying an incident never resends requests or injects faults.

The first anomalous trace provides the initial response sequence. Later events record repeated anomalies, detection, selected affected-request totals and recovery. Long incidents retain counts at powers of two and the latest observation. Opening an ongoing incident captures a snapshot. Reopen it to see newer events. Markdown reports include the timeline and triggering trace.

## Detection

The backend groups spans by trace ID and follows parent IDs. It evaluates a recent trace with a root span once after a quiet period of 350 ms for the demo or five seconds for external telemetry. The deepest failing dependency takes priority, followed by latency anomalies. Parallel candidates are ranked by duration.

- **Latency.** Each service and operation starts with a 400 ms limit. After 20 healthy observations, FaultLens uses up to 64 recent healthy samples. The threshold is the median plus the largest of 40 ms, 60% of that median, or six scaled median absolute deviations (MAD × 1.4826). Failed and anomalous traces do not train the baseline. Click a service on the map to see its current thresholds.
- **Repeated failures.** Three consecutive errors or three consecutive latency anomalies for an operation trigger an incident. A gap above 15 seconds resets the run.
- **Intermittent failures.** The latest 20 outcomes are compared with the preceding 40–80. The error rate must reach at least 20%, increase by 10 percentage points and exceed or match the previous rate plus three binomial standard errors.
- **Recovery.** Three consecutive healthy observations of the affected operation resolve its incident.

Treat the result as a hypothesis. Late spans, partial traces and clock skew can affect attribution. A normally slow operation may trigger the initial limit before a baseline is available. Per-source detector state is capped at 1,000 recently used operations.

## Persistent storage

The default SQLite file is `data/faultlens.sqlite`. Set `FAULTLENS_DB` before startup to change it. The built-in Node SQLite module may print an experimental warning. A single server process owns this file and uses a bounded memory cache for charts. The database, write-ahead log and shared-memory files are excluded from Git and Docker build contexts. Docker Compose mounts the named volume `faultlens-data` at `/app/data`.

Trace ingestion commits before acknowledgement. Each evaluation batch stores completion flags, detector state and incident changes in one transaction. Restarts recover recent traces, learned baselines, active incidents, replay events and the selected demo scenario. Raw traces expire independently of incident evidence. The database can contain sensitive span names and messages. Limit local access and keep it out of source control.

For an upgrade from a running in-memory 0.1 server, run `node scripts/import-memory.js` once before stopping that server and before creating a database. The script imports the incidents and latest 100 traces per project available from its WebSocket. Imported timelines use the original evidence trace and incident timestamps. The importer refuses to overwrite a database.

## Scope and limits

- Email verification and password recovery require a configured mail provider. There is no automatic secret redaction. Remove sensitive data before sending traces. For a custom reverse proxy set the exact HTTPS origin in `FAULTLENS_ORIGIN`, preserve Host and forward WebSocket upgrades. HTTPS origins enable Secure cookies.
- SQLite retains up to 30 minutes or 60,000 raw traces per source, with at most 128 spans per trace. The dashboard lists the newest 100. Active incidents and the last 60 resolved incidents per source retain their evidence and replay timelines.
- The trace receiver accepts OTLP/HTTP protobuf (`application/x-protobuf`) or JSON (`application/json`) with optional gzip. The limit is 4 MiB before and after decompression. Split large batches on HTTP 413. The receiver projects a subset of span fields and does not accept gRPC or independent log or metric ingestion.
- New traces stream over the dashboard WebSocket once per second. Pausing the UI leaves server collection running.

## Development

- `npm test` runs unit tests and a loopback integration test.
- `npm run build` type-checks the frontend, builds both entry points and pre-renders the public site and all guides. Run `npm run smoke` against a running production build.
- `src/site/guides.ts` provides documentation, section anchors and local search content. `src/site/Demo.tsx` contains the public sample incidents.
- `server/monitor.js` handles ingestion and aggregation. `server/detector.js` evaluates anomalies and records incident events. `server/storage.js` manages SQLite.
- `server/demo.js` runs the demo services, fault controls and traffic.
- `server/main.js` serves the UI, project API, OTLP endpoint and WebSocket feed. `server/accounts.js` manages users, sessions, projects and ingestion keys.
- `src/` contains the TypeScript dashboard. The logo is in `public/logo.svg`.
