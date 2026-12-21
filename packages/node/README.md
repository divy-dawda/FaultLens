# FaultLens for Node.js

Connect a Node.js backend to [FaultLens](https://faultlens-production.up.railway.app/docs/discovery)
and discover dependencies as requests run. Supports CommonJS and ES modules on Node.js 22.15+.

## Install and connect

Install the package using the command from **Projects → Connect → Node SDK**.
Copy the three settings into a private backend `.env` file. Give each service a unique name.
Replace the example endpoint with your workspace URL and use HTTPS outside localhost.

```dotenv
FAULTLENS_SERVICE_NAME=orders-api
FAULTLENS_ENDPOINT=http://127.0.0.1:4173/v1/traces
FAULTLENS_KEY=YOUR_PROJECT_INGESTION_KEY
```

Replace `server.js` with your entry file. Preload before your application imports any drivers.

```sh
node --env-file=.env --import faultlens-node/register server.js
```

If your host already supplies these environment variables, omit `--env-file=.env`.
Remove previous FaultLens middleware and other OpenTelemetry startup hooks to avoid duplicate spans.
Keep credentials out of version control, frontend bundles and logs.

Exercise a route that queries a database or calls an API. Open **Dependencies** and **Traces** in
the same project. Compatible OpenTelemetry drivers include HTTP, fetch, Express, MongoDB, Redis,
PostgreSQL, MySQL, KafkaJS, amqplib and gRPC. Driver versions and execution paths affect coverage.

## Optional source locations (0.2.0)

Set `FAULTLENS_SOURCE_ROOT` to the repository root at runtime and `FAULTLENS_COMMIT_SHA` to the full 40-character deployed Git revision. Railway's RAILWAY_GIT_COMMIT_SHA and GitHub's GITHUB_SHA are also recognized. Enable Node source maps for compiled code and include the maps in your deployment.

This opts into stack inspection for supported client and producer calls. A matching application frame adds the relative file, line, function when available, and revision. Stack inspection adds overhead. To record an error inside an active request, import `recordError` from `faultlens-node` and call `recordError(error)` in your existing catch block. Keep your usual error handling. The helper is inactive without a source root. Never put secrets in file or function names.

## Data and lifecycle

The SDK exports service names, route templates, operation labels, timing, status and public API
hostnames. It omits raw SQL, request bodies, headers, outgoing paths and exception text.
Keep sensitive values out of service names, route templates and hostnames. Set
`FAULTLENS_API_HOSTS=api.example.com,api.stripe.com` to group other public hosts anonymously.
Local addresses are grouped. No host allowlist is required.

Set `FAULTLENS_ENABLED=false` to disable tracing. Export failures back off and may drop spans.
The SDK flushes during normal Node shutdown. If your server explicitly exits, stop accepting
requests first and await shutdown in your existing exit handler.

```js
const { shutdown } = await import('faultlens-node')
await shutdown()
```
