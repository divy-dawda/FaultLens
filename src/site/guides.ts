import { sdkArchive, sdkInstall, sdkStart } from '../sdk'
import { pythonInstall, pythonInit, javaAgent, javaStart, goInstall, traceConfig } from '../languages'
import goExample from '../../scripts/languages/hello.go?raw'

type Section = {
  title: string
  text: string
  code?: string
  language?: string
  note?: string
  link?: [string, string]
}
type Guide = { slug: string; group: string; title: string; intro: string; sections: Section[] }
export const guides: Guide[] = [
  {
    slug: '',
    group: 'Get started',
    title: 'Quickstart',
    intro:
      'Follow a failed checkout across three services, then connect your own application to a private project.',
    sections: [
      {
        title: 'Explore a sample incident',
        text: 'Open the interactive demo on the homepage. Choose Payment outage, Slow cache or Database timeout. Select Trace to compare span durations. Select Replay to see the order in which services responded. The sample runs in your browser without an account.',
      },
      {
        title: 'Create your account',
        text: 'Select Get started and enter your email. If prompted, select Send verification code and enter the six digits from your inbox within ten minutes. Choose a unique password of at least 12 characters and select Create account to open Projects. Invite-only servers also require a registration code from the operator.',
      },
      {
        title: 'Recover your password',
        text: 'On servers with email enabled, choose Forgot password? on the sign-in page. Request a reset code for your verified address. Enter the latest code, choose a new password and sign in again. This signs out your other sessions and keeps projects and ingestion keys intact.',
        note: 'If you registered before email verification was enabled, sign in with your existing password and verify your email once to enable recovery. Check spam and wait a minute before requesting another code.',
      },
      {
        title: 'Delete your account',
        text: 'Open My account, select Delete account and review the project count. Enter your signed-in email and current password, then select Permanently delete account. You will be signed out everywhere. Your private projects, keys, traces, incidents, replays and learned baselines are removed from this installation. Stop your exporters to avoid rejected requests.',
        note: 'Deletion cannot be undone. A new account with the same email starts empty. The shared demo stays available. Existing backups, downloaded reports and email provider logs are separate copies.',
      },
      {
        title: 'Set up a private project',
        text: 'Open Projects and select Create project or New project. Give it a name such as Checkout staging. Save the ingestion key in a secret store before closing the connection guide. Each key sends traces to one project.',
        note: 'The demo store is shared among signed-in users. Only the owner of a private project can view its traces and reports.',
      },
      {
        title: 'Verify your first trace',
        text: 'Choose Send test trace and open the dashboard. Look for sample-gateway calling sample-api. Configure your service using the OpenTelemetry guide, then make a request. The connection guide shows Application connected after receiving a non-sample trace.',
      },
      {
        title: 'Investigate a failure',
        text: 'Switch to Demo store. In Fault lab, choose a scenario. Watch the service map change and open the incident to inspect its evidence. Select Restore system when finished. Three healthy requests resolve the incident.',
      },
    ],
  },
  {
    slug: 'installation',
    group: 'Get started',
    title: 'Local installation',
    intro:
      'Run the site, dashboard, trace receiver and demo store together. Start from a local copy of the project directory.',
    sections: [
      {
        title: 'Start with Node.js',
        text: 'Install Node.js 22.14 or newer and npm. From the project root, install dependencies, build the site and start the server.',
        language: 'Shell',
        code: 'git clone https://github.com/divy-dawda/FaultLens.git\ncd FaultLens\nnpm ci\nnpm run build\nnpm start',
        note: 'Open http://127.0.0.1:4173 in your browser. The workspace is at /app. The server binds to loopback by default.',
      },
      {
        title: 'Start with Docker Compose',
        text: 'Alternatively, run the local Compose configuration. Stop the Node server first if it uses port 4173. Compose publishes the same loopback port and stores SQLite in a named volume.',
        language: 'Shell',
        code: 'git clone https://github.com/divy-dawda/FaultLens.git\ncd FaultLens\ndocker compose up --build -d\ndocker compose ps',
      },
      {
        title: 'Check readiness',
        text: 'A ready server returns HTTP 200 with ready set to true. During initialization the endpoint may return 503.',
        language: 'Shell',
        code: 'curl -fsS http://127.0.0.1:4173/api/health',
      },
      {
        title: 'Develop locally',
        text: 'Run npm run dev to use Vite. Refresh after editing the UI. Restart after backend changes. Use a separate FAULTLENS_DB file for development and run npm test for automated checks.',
      },
    ],
  },
  {
    slug: 'opentelemetry',
    group: 'Connect',
    title: 'OpenTelemetry',
    intro:
      'Send OTLP/HTTP traces in protobuf or JSON with a project key. Give each service a unique name and propagate W3C trace context across calls.',
    sections: [
      {
        title: 'Configure an exporter',
        text: 'Choose Projects and open Connect. Set these variables in the instrumented service’s environment and restart it. Replace the local endpoint and key for your installation. JSON exporters can use http/json instead of http/protobuf.',
        link: ['Python, Java and Go setup', '/docs/languages'],
        language: 'Environment',
        code: traceConfig('checkout-api', 'http://127.0.0.1:4173/v1/traces', 'YOUR_INGESTION_KEY'),
        note: 'Keep the key out of browser bundles, logs and source control. Use HTTPS when traces cross a network.',
      },
      {
        title: 'Try a Node.js trace',
        text: 'Install these packages and set FAULTLENS_KEY to your ingestion key. Save the next example in trace.mjs, update its URL and run node trace.mjs.',
        language: 'Shell',
        code: 'npm install @opentelemetry/sdk-trace-base@2.8.0 @opentelemetry/resources@2.8.0 @opentelemetry/exporter-trace-otlp-http@0.219.0',
      },
      {
        title: 'Send a span',
        text: 'This example sends one span named hello. To connect services in a single trace, instrument inbound and outbound requests and forward traceparent.',
        language: 'trace.mjs',
        code: `import { BasicTracerProvider, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base'
import { resourceFromAttributes } from '@opentelemetry/resources'
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http'

const exporter = new OTLPTraceExporter({
  url: 'http://127.0.0.1:4173/v1/traces',
  headers: { 'x-faultlens-key': process.env.FAULTLENS_KEY }
})
const provider = new BasicTracerProvider({
  resource: resourceFromAttributes({ 'service.name': 'checkout-api' }),
  spanProcessors: [new SimpleSpanProcessor(exporter)]
})
provider.getTracer('checkout').startSpan('hello').end()
await provider.shutdown()`,
      },
      {
        title: 'Use a Collector',
        text: 'Add this exporter to your Collector configuration. Include otlphttp/faultlens in the exporters list for the traces pipeline. Use a hostname the Collector can reach.',
        language: 'YAML',
        code: `exporters:
  otlphttp/faultlens:
    traces_endpoint: https://faultlens.example.com/v1/traces
    encoding: json
    compression: none
    headers:
      x-faultlens-key: \${env:FAULTLENS_KEY}`,
      },
      {
        title: 'Receiver limits',
        text: 'POST /v1/traces accepts application/x-protobuf or application/json with optional gzip. The limit is 4 MiB both before and after decompression. Use hexadecimal IDs in JSON and binary IDs in protobuf. FaultLens keeps up to 128 spans per trace. Use HTTP for traces only. gRPC, log and metric ingestion are unsupported.',
      },
    ],
  },
  {
    slug: 'languages',
    group: 'Connect',
    title: 'Python, Java and Go',
    intro:
      'Connect services written in different languages to one project. FaultLens uses standard OpenTelemetry agents and HTTP exporters.',
    sections: [
      {
        title: 'Configure each service',
        text: 'Open your private project, choose Connect app and select a language. Give each process a distinct service name, such as python-shop or java-stock. Select Environment for deployment settings or run the PowerShell or Bash snippet in your terminal. The shell snippets prompt for a key. Start the service in that same session.',
        note: 'Use a key from the same project for each service. Keep keys on the server. Use the HTTPS endpoint from Connect app for a hosted project. The settings disable metric and log export, so preserve any separate exporters you already use.',
      },
      {
        title: 'Python',
        text: 'Activate your virtual environment and install your application dependencies first. Bootstrap installs instrumentation for supported packages it finds, such as Flask and Requests. Review the dependencies before deploying.',
        language: 'Shell',
        code: pythonInstall,
        link: [
          'OpenTelemetry Python instrumentation',
          'https://opentelemetry.io/docs/zero-code/python/',
        ],
      },
      {
        title: 'Start Python',
        text: 'Add these lines to your entry file before importing your framework or database driver. Start the app with your usual command, for example python app.py. This approach also works with spaces in Windows paths.',
        language: 'Python',
        code: pythonInit,
        note: 'Alternatively, leave your code unchanged and run opentelemetry-instrument python app.py in a virtual environment whose path has no spaces. Use only one startup method.',
      },
      {
        title: 'Java',
        text: 'Download the official Java agent into the directory containing your application JAR. Replace app.jar with your filename and keep the agent argument before -jar. The agent instruments supported server frameworks, HTTP clients and database drivers at startup.',
        link: ['Download opentelemetry-javaagent.jar', javaAgent],
        language: 'Shell',
        code: javaStart,
      },
      {
        title: 'Go',
        text: 'For a standalone test, run go mod init example.com/faultlens in an empty directory first. In an existing Go module, install the exporter directly.',
        language: 'Shell',
        code: goInstall,
        link: ['OpenTelemetry Go exporters', 'https://opentelemetry.io/docs/languages/go/exporters/'],
      },
      {
        title: 'Send a Go trace',
        text: 'In the test module, save this as hello.go and run go run . with your project environment set. Look for hello in Traces. In a server, initialize the provider once, wrap handlers and clients with instrumentation such as otelhttp, and shut down the provider when the process exits.',
        language: 'hello.go',
        code: goExample.trim(),
      },
      {
        title: 'Other languages',
        text: 'Choose OTLP in Connect app. Install an OpenTelemetry SDK for your runtime, enable tracing for the libraries you use and configure its OTLP/HTTP exporter. If it ignores environment variables, set the full /v1/traces URL, x-faultlens-key header and HTTP protobuf encoding in code using your secret store.',
        link: ['OpenTelemetry language SDKs', 'https://opentelemetry.io/docs/languages/'],
      },
      {
        title: 'Verify a distributed request',
        text: 'Make a request that calls a second service. Allow a few seconds for export. Open Traces and select the request. You should see both service names on one trace. If there are separate traces, confirm the client sends traceparent and the receiving server extracts it. Only instrumented calls appear on the map.',
        note: 'Review telemetry before sending real traffic. Agents can transmit SQL, URLs and exceptions. Redact sensitive attributes in the SDK or Collector and keep service and span names free of personal data. The Node SDK’s hostname filtering applies only to that SDK.',
      },
    ],
  },
  {
    slug: 'discovery',
    group: 'Connect',
    title: 'Automatic discovery',
    intro:
      'Start a Node.js service with OpenTelemetry and see the databases, caches, queues, APIs and other services it actually calls.',
    sections: [
      {
        title: 'Install once per service',
        text: 'Open Projects, select Connect, then Node SDK. Install the package from npm in your backend folder using Node.js 22.15 or newer. For source locations use the versioned archive in the GitHub guide instead. Remove any earlier FaultLens middleware or OpenTelemetry startup hook to prevent duplicate telemetry.',
        link: ['Connect GitHub source locations', '/docs/github'],
        language: 'Shell',
        code: sdkInstall,
        note:
          'If you already installed the SDK from a .tgz file, you can keep that installation. A versioned download is also available at ' +
          sdkArchive +
          ' on your FaultLens server.',
      },
      {
        title: 'Set the project and service',
        text: 'Copy the three values from the connection guide into your private .env file. Use the same project for related services and give each service a distinct name. Use HTTPS outside localhost.',
        language: 'Environment',
        code: 'FAULTLENS_SERVICE_NAME=orders-api\nFAULTLENS_ENDPOINT=http://127.0.0.1:4173/v1/traces\nFAULTLENS_KEY=YOUR_INGESTION_KEY',
        note: 'Keep credentials and .env files out of source control and frontend bundles.',
      },
      {
        title: 'Start before your application loads',
        text: 'Replace server.js with the entry file. Exercise a route that uses the database or calls another API. In the dashboard, open Dependencies to filter by caller or type, compare P95 latency and error rates, then select a row for operation details and traces.',
        language: 'Shell',
        code: sdkStart,
        note: 'Omit --env-file=.env when the hosting provider supplies the variables. Preload the SDK for both CommonJS and ES modules. Your existing entry file can stay unchanged.',
      },
      {
        title: 'Stop tracing or flush before exit',
        text: 'Set FAULTLENS_ENABLED=false and restart the process to disable automatic discovery. During normal Node shutdown the SDK flushes buffered spans. For an explicit process exit, await shutdown after your server stops accepting requests.',
        language: 'JavaScript',
        code: "const { shutdown } = await import('faultlens-node')\nawait shutdown()",
      },
      {
        title: 'What appears automatically',
        text: 'The Node connector enables compatible OpenTelemetry instrumentation for HTTP, fetch, Express, MongoDB, pg, mysql, mysql2, Redis, ioredis, Memcached, Cassandra, Oracle, Tedious, KafkaJS, amqplib and gRPC. Coverage depends on driver versions and code paths. Other languages and drivers can send compatible OTLP spans, including SQLite spans. No traffic means no discovery.',
        note: 'Calls to services with matching trace context are linked across backends. Client and server spans can arrive separately. Uninstrumented services appear by provider or hostname. Browser requests directly to a CDN are outside your backend trace.',
      },
      {
        title: 'Control exported data',
        text: 'The connector sends route templates, service names, operation labels, timing, status and public API hostnames. Unknown APIs appear by hostname. IP addresses, local names and internal suffixes are grouped as Internal HTTP. After 100 distinct public hosts, additional names are grouped. To limit visible hostnames, set FAULTLENS_API_HOSTS to a comma-separated list. Unlisted public hosts appear under Other HTTP.',
        note: 'Avoid private values in service names and route templates. The connector omits request bodies, raw queries, SQL, URL paths for outgoing calls, exception text, credentials and headers. Configure equivalent redaction separately for third-party exporters.',
      },
      {
        title: 'Investigate an incident',
        link: ['Trace a failure back to GitHub', '/docs/github'],
        text: 'The detector compares operations with their learned latency thresholds. For competing signals it favors repeated failures and delays that exceed their usual limits by a larger factor. It groups repeated calls to the same operation under one caller and counts overlapping time once. Review the triggering trace to confirm the probable cause. A dependency error can be handled without failing the request.',
      },
    ],
  },
  {
    slug: 'express',
    group: 'Connect',
    title: 'Express dependencies',
    intro:
      'Trace MongoDB commands and automatically discover HTTP APIs inside each Express request with a lightweight connector.',
    sections: [
      {
        title: 'Install the connector',
        text: 'In your workspace, open Projects, Connect, then Express. Download faultlens-express.mjs next to your Express app file. It uses Node.js 22.14 or newer and needs no additional packages. Set FAULTLENS_KEY to your project ingestion key in the backend environment.',
        note: 'Keep the key out of frontend code and source control. Remove the earlier FaultLens request middleware to avoid counting requests twice.',
      },
      {
        title: 'Connect Express and Mongoose',
        text: 'Load your environment before calling connectFaultLens. Register it before your routes. Use your own FaultLens endpoint and service name. Pass the Mongoose connection or a MongoClient, then enable command monitoring in your existing connection options.',
        language: 'JavaScript',
        code: `import express from 'express'
import mongoose from 'mongoose'
import { connectFaultLens } from './faultlens-express.mjs'

const app = express()
connectFaultLens(app, {
  service: 'youplay-api',
  endpoint: 'http://127.0.0.1:4173/v1/traces',
  mongo: mongoose.connection,
  mounts: ['/api/v1/videos', '/api/v1/users']
})
await mongoose.connect(process.env.MONGODB_URI, { monitorCommands: true })`,
        note: 'Use HTTPS outside localhost. The optional mounts list preserves fixed router prefixes. Omit mongo and the database connection if you only want HTTP tracing.',
      },
      {
        title: 'Check the service map',
        text: 'Load a video list that queries MongoDB. For Cloudinary, use a feature that calls its API from the backend, such as an avatar upload. Open Service map and select each dependency for call count, failure rate and P95 latency. In Traces, filter by Dependency errors to find failures even when the parent request succeeded.',
        note: 'A health check, a cached response or a browser loading media directly from a CDN may make no backend dependency calls.',
      },
      {
        title: 'Coverage and privacy',
        text: 'Node HTTP, HTTPS and fetch calls send public hostnames by default. To restrict discovery to Cloudinary plus selected hosts, pass an array of exact hostnames as apiHosts. The connector sends route templates, operation labels, service names, timing and failure status. It omits database arguments, documents, headers, full URLs, file contents and exception text.',
        note: 'Each response exports up to 127 completed dependency calls plus its own span. Background work and failures before a driver command starts are outside this trace. Busy exporters can drop traces and back off after rate limits.',
      },
    ],
  },
  {
    slug: 'projects',
    group: 'Connect',
    title: 'Projects and keys',
    intro: 'Separate environments and control who can send traces.',
    sections: [
      {
        title: 'Choose a project boundary',
        text: 'Use separate projects for staging and production. All services involved in a request should use keys for the same project. Spans from different projects cannot form one trace.',
      },
      {
        title: 'Compare projects',
        text: 'Projects shows request counts and error rates over 15 minutes, active incidents and the latest retained trace. It refreshes every eight seconds. Use the selector at the top of the dashboard to switch projects.',
      },
      {
        title: 'Rotate a key',
        text: 'Open Projects, Connect, then Manage keys. Generate a key, save it, update the exporter and verify a new trace before revoking the old key. An ingestion key grants write access only. Revocation preserves existing traces.',
      },
      {
        title: 'Account access',
        text: 'Accounts stay on the installation. Sessions expire after seven days. Open My account and sign out to end a session earlier. Each project has one owner. Shared project memberships are unavailable.',
      },
    ],
  },
  {
    slug: 'tracing',
    group: 'Investigate',
    title: 'Service maps and traces',
    intro: 'Use request paths and span timing to narrow down an unusual delay.',
    sections: [
      {
        title: 'Read the overview',
        text: 'Choose a 1, 5 or 15 minute window. Request rate and P95 latency use root spans. Error rate is the percentage of requests whose root span reported an error. Changes compare the selected window with the preceding one.',
      },
      {
        title: 'Follow a dependency',
        text: 'A connection appears when parent and child spans have different service names. Map nodes show P95 latency over the last ten seconds. Select one to see callers, dependencies and learned thresholds. A missing edge can indicate a missing parent span.',
      },
      {
        title: 'Inspect a request',
        text: 'Open Traces, filter by operation, service or trace ID and select a request to see its waterfall. Child spans can overlap. Compare each start and end time with the parent before attributing the entire delay to a child.',
      },
      {
        title: 'Pause the view',
        text: 'Select Live to pause the current view. Collection continues. Logs shows events derived from spans. It does not receive separate log records.',
      },
    ],
  },
  {
    slug: 'detection',
    group: 'Investigate',
    title: 'Anomaly detection',
    intro:
      'FaultLens ranks probable causes using errors, timing and request paths. Check the evidence before changing a service.',
    sections: [
      {
        title: 'Learn normal latency',
        text: 'An operation starts with a 400 ms threshold. After 20 healthy samples, FaultLens uses the median and median absolute deviation (MAD) of up to 64 recent healthy values per service and operation.',
        language: 'Latency threshold',
        code: 'median + max(40 ms, 0.60 × median, 6 × 1.4826 × MAD)',
        note: 'A consistently slow operation can trip the initial limit before it has a baseline. Check the sample count in service details.',
      },
      {
        title: 'Recognize repeated signals',
        text: 'Three consecutive errors or latency anomalies can open an incident. An observation gap above 15 seconds resets the run. For intermittent failures, the last 20 outcomes are compared with the preceding 40 to 80. The error rate must reach 20%, rise by 10 percentage points and meet the three-standard-error threshold.',
      },
      {
        title: 'Rank possible causes',
        text: 'The detector prefers a failing dependency over its caller. Without errors it checks for unusually slow operations. Among parallel candidates, it favors the longest duration. Clock skew, missing spans and delayed exports can affect attribution.',
      },
      {
        title: 'Confirm recovery',
        text: 'Three healthy requests to the affected operation close the incident. Earlier failures can remain visible in windowed metrics. Check the service map and inspect a new request.',
      },
    ],
  },
  {
    slug: 'analysis',
    group: 'Investigate',
    title: 'AI-assisted analysis',
    intro:
      'Open an incident to see a likely failure pattern, evidence from the triggering trace and a suggested fix to verify.',
    sections: [
      {
        title: 'Investigate an incident',
        text: 'Open Incidents and select Investigate. The AI analysis view explains what to check, suggests a change and lists signals to watch afterward. Use Trace & evidence to inspect the original detector rule, request path and individual spans. Replay shows the sequence of events.',
        note: 'The analysis is advisory. FaultLens never applies fixes, changes your code or retries a failed operation.',
      },
      {
        title: 'Try a payment failure',
        text: 'In Demo store, open Fault lab and choose Payment outage. Investigate the Payments incident. The HTTP 503 points to a server-side failure. Check which service reported it first. A release regression or an unavailable provider would require additional evidence. Select Restore system to stop the simulated outage.',
      },
      {
        title: 'How the model works',
        text: 'The detector selects the likely failing operation. A small nearest-neighbor classifier in your browser compares the triggering span with labeled failure examples using weighted word similarity. It uses the dependency type, error category, HTTP status and repeated calls when available. The three nearest examples vote on a troubleshooting guide. Checks and fixes are written in advance.',
        note: 'No external AI service, API key or model download is required. Your traces stay within your FaultLens installation and browser. The model uses fixed examples and does not train on customer incidents.',
      },
      {
        title: 'Interpret the evidence',
        text: 'Specific signal indicates a recognizable error or repeated call pattern. Dependency type indicates broader guidance. Mixed signals means another operation under the same caller failed. Limited evidence means the match was unclear. These labels describe evidence, not probabilities.',
        note: 'For latency incidents, compare the observed duration against the threshold at detection. Repeated calls count overlapping time once. The history count covers earlier retained incidents in the selected project with the same service, operation and incident type. Similar symptoms can have different causes.',
      },
      {
        title: 'Verify and share',
        text: 'Compare a healthy trace with the incident before making changes. Test the proposed fix in a controlled environment. Check the same operation under comparable load after the change. The Markdown report includes the analysis and original evidence. Review service names, messages and identifiers before sharing it.',
        link: ['Review detector rules', '/docs/detection'],
      },
    ],
  },
  {
    slug: 'github',
    group: 'Investigate',
    title: 'GitHub source locations',
    intro:
      'Follow an incident from the triggering span to a recorded file, function and line at the deployed Git revision. Link each service separately.',
    sections: [
      {
        title: 'Link a repository',
        text: 'Open a private project and choose Settings → GitHub repositories. Enter the application service name exactly as it appears in your telemetry, such as youplay-api, and its GitHub URL or owner/repository. Select Link repository. For a dependency like Cloudinary, link the backend that made the call.',
        note: 'Linking stores the repository name for this project. It does not grant FaultLens access to your GitHub account. You can update the link or remove it here. Existing source locations remain in recorded traces.',
      },
      {
        title: 'Enable Node.js source tracking',
        text: 'Use Node.js 22.15 or newer. Install the source-enabled archive from your FaultLens server in the backend folder. This updates the existing faultlens-node installation. The original npm release 0.1.0 lacks source capture. Keep your existing service name, endpoint and key.',
        language: 'Shell',
        code: 'npm install https://faultlens-production.up.railway.app' + sdkArchive,
      },
      {
        title: 'Identify the deployed code',
        text: 'Set FAULTLENS_SOURCE_ROOT to the repository root at runtime. A dot works when the service starts in the repository root. Use the parent directory for a service started one directory below it. Run git rev-parse HEAD in the checkout used to build the service and replace the placeholder with that full SHA. When available, the SDK reads RAILWAY_GIT_COMMIT_SHA or GITHUB_SHA automatically if FAULTLENS_COMMIT_SHA is unset.',
        language: 'Backend environment',
        code: 'FAULTLENS_SOURCE_ROOT=.\nFAULTLENS_COMMIT_SHA=FULL_40_CHARACTER_SHA',
        note: 'Refresh the revision on each deploy. Uncommitted changes, bundled files, missing source maps and mismatched builds can produce misleading lines. Never guess a revision from the current branch.',
      },
      {
        title: 'Capture the application frame',
        text: 'Start the service with the preload. The SDK inspects supported outgoing calls while the application stack is available. For compiled applications, generate and deploy source maps. In an existing error handler you can also import recordError from faultlens-node and call recordError(error) inside an active request before continuing normal error handling.',
        code: 'node --enable-source-maps --env-file=.env --import faultlens-node/register server.js',
        language: 'Shell',
        note: 'Stack inspection is opt-in and adds overhead. The SDK sends relative source paths, line numbers, available function names and revision. It omits stack text and source contents. Avoid secrets in filenames and function names.',
      },
      {
        title: 'Connect other OpenTelemetry SDKs',
        text: 'Set vcs.ref.head.revision on the resource and code.file.path, code.line.number and optionally code.function.name on the relevant span. Use repository-relative paths. For absolute paths, supply faultlens.source.root on the resource. FaultLens can also extract supported Node and Python frames from exception.stacktrace events. Scrub sensitive telemetry before export.',
        link: [
          'OpenTelemetry code attributes',
          'https://opentelemetry.io/docs/specs/semconv/registry/attributes/code/',
        ],
      },
      {
        title: 'Review the line and file history',
        text: 'Trigger a new incident in a test environment. Choose Incidents → Investigate → Code. An exception frame points into a reported stack. A call site identifies where the application invoked a dependency. A caller frame is a fallback from a parent span. Older incidents without source data cannot be reconstructed.',
        note: 'Use Open on GitHub for private repositories. Preview public code sends the repository, path and revision directly from your browser to GitHub without credentials. It shows up to seven lines and three file commits at that revision. The newest available patch is checked for an added or modified line. A match is a clue, not proof of cause. GitHub limits, missing patches or files over 1 MiB may prevent a preview. Reports include location metadata and links, never fetched code.',
        link: [
          'GitHub file history API',
          'https://docs.github.com/en/rest/commits/commits#list-commits',
        ],
      },
    ],
  },
  {
    slug: 'alerts',
    group: 'Investigate',
    title: 'Incident alerts',
    intro:
      'Send incident and recovery notifications to a verified inbox, a Slack channel or a Discord channel. Alerts are off by default for each private project.',
    sections: [
      {
        title: 'Choose a project',
        text: 'Open your project, select Incidents and choose Alert settings. You can also open Alert settings from Settings. Choose one or more channels, set your rules and select Save changes. The shared demo cannot send alerts.',
        note: 'Choose destinations you control. Recipients see the project and service names, incident number, type, affected requests, detection latency, time and a link. The link requires the project owner to sign in. Keep sensitive data out of names.',
      },
      {
        title: 'Email',
        text: 'Select Email to notify your verified account address. Self-hosted servers need the Brevo sender used for verification. Email alerts share the server’s sending allowance with login codes.',
      },
      {
        title: 'Slack',
        text: 'Enable Incoming Webhooks in a Slack app, add a webhook to your workspace and select a channel. Copy the URL beginning with https://hooks.slack.com/services/ into the Slack field. Use the original URL without query parameters.',
        link: [
          'Create a Slack incoming webhook',
          'https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/',
        ],
      },
      {
        title: 'Discord',
        text: 'In the channel settings, open Integrations and create a webhook. Copy its URL beginning with https://discord.com/api/webhooks/ into the Discord field. FaultLens disables message mentions.',
        link: [
          'Discord webhook setup',
          'https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks',
        ],
        note: 'Treat webhook URLs like passwords. Saved URLs are hidden. Paste a replacement or uncheck a channel and save to remove it, its delivery history and queued messages. Messages already submitted to the provider cannot be recalled.',
      },
      {
        title: 'Tune notifications',
        text: 'Choose errors, latency or both. The default of three affected requests allows alerts as soon as the detector opens an incident. Increase this count to wait for more impact. A minimum latency of 800 ms filters out latency incidents measured below 800 ms at detection. This setting has no effect on errors or dashboard detection.',
        note: 'Each matching active incident queues one opening alert per channel. Recovery follows a successful opening notification when enabled. Incidents that open and recover within one evaluation batch are skipped. Changes apply on the next incident update.',
      },
      {
        title: 'Check delivery',
        text: 'Select Send test beside a saved channel. It sends a real message without creating an incident. Recent deliveries lists the last six results. Accepted means the provider acknowledged the message. For Failed, check the webhook or sender. For Limit reached, wait for the usage window to reset. Tests have a one-minute cooldown.',
        note: 'Transient delivery errors can be retried twice. A timeout or restart after provider acceptance can cause duplicate messages. The server must be running to evaluate incidents and deliver alerts. The dashboard can stay closed.',
      },
      {
        title: 'Sending limits and backups',
        text: 'Each project has up to 10 alert email attempts per rolling day and 120 attempts per webhook channel per rolling hour. Across the installation, alerts stop at 40 email attempts or 200 total emails in 24 hours, whichever comes first. Tests and retries count. Authentication can use the full 250-attempt budget.',
        note: 'For self-hosted backups, keep a separate secure copy of the .alerts.key file next to the original SQLite database. Restore the key beside the restored database or enter replacement webhooks. A SQLite backup alone cannot decrypt them.',
      },
    ],
  },
  {
    slug: 'replay',
    group: 'Investigate',
    title: 'Incident replay',
    intro:
      'Reconstruct an incident from recorded events without resending requests or modifying the application.',
    sections: [
      {
        title: 'Open the timeline',
        text: 'Select Incidents and choose Replay. The first anomalous trace shows the order in which dependencies responded. Later events capture repeated signals, detection, selected impact counts and recovery.',
      },
      {
        title: 'Compare events',
        text: 'Play at 0.5× to 4× speed, step through events, select a timeline entry or drag the slider. Playback advances by event. Use the timestamps for elapsed time. Reopen an ongoing incident to load its latest snapshot.',
      },
      {
        title: 'Export evidence',
        text: 'Use Investigation or Reports to download a Markdown report with the probable cause, detection evidence, timeline and triggering trace. Review service names and messages before sharing.',
      },
    ],
  },
  {
    slug: 'deployment',
    group: 'Operate',
    title: 'Deployment',
    intro:
      'Deploy one FaultLens instance with Docker Compose, Caddy and persistent SQLite storage on a server you control.',
    sections: [
      {
        title: 'Prepare the host',
        text: 'Install Docker Engine with the Compose plugin and copy the source tree onto the server. Point your public domain to that host. Allow inbound TCP traffic on ports 80 and 443. The application port stays inside the Compose network.',
      },
      {
        title: 'Configure access',
        text: 'Copy .env.example to .env and use a hostname without a scheme or path. Set FAULTLENS_REGISTRATION to open for public signup. For invite-only access, keep the default invite setting and generate a private FAULTLENS_SIGNUP_CODE with openssl rand -hex 32.',
        language: '.env',
        code: 'FAULTLENS_DOMAIN=faultlens.example.com\nFAULTLENS_REGISTRATION=open',
        note: 'Switching registration modes leaves existing accounts and projects intact. Keep .env out of Git.',
      },
      {
        title: 'Enable email verification and recovery',
        text: 'Verify a sender with Brevo and configure BREVO_API_KEY and FAULTLENS_EMAIL_FROM together on the server. Keep both settings private. After activation, the server requires these settings on every restart. Test delivery to an inbox you control. FaultLens limits delivery attempts to 250 per rolling 24 hours.',
      },
      {
        title: 'Build and launch',
        text: 'Run these commands from the project directory. Caddy handles certificates and forwards HTTP and WebSocket connections. This deployment has its own data volume. Local accounts and incidents are not uploaded.',
        language: 'Shell',
        code: 'docker compose -f compose.production.yaml config --quiet\ndocker compose -f compose.production.yaml up --build -d\ndocker compose -f compose.production.yaml ps',
      },
      {
        title: 'Verify the deployment',
        text: 'Replace the hostname below. Register, create a project and send a test trace. Verify the map updates. Restart the application container and confirm that the project is still present.',
        language: 'Shell',
        code: 'curl -fsS https://faultlens.example.com/api/health\ndocker compose -f compose.production.yaml logs --tail 50 faultlens',
      },
      {
        title: 'Plan for limits',
        text: 'Use one app replica with persistent storage. Production servers with open registration allow five projects per account and five active keys per project. Each minute the receiver accepts up to 1,000 spans per project and 3,000 across all private projects. Reduce sampling or batch size if you receive HTTP 429. Remove secrets from traces before sending them.',
      },
    ],
  },
  {
    slug: 'storage',
    group: 'Operate',
    title: 'Storage and backups',
    intro: 'Keep a consistent snapshot outside the application volume before upgrading.',
    sections: [
      {
        title: 'Understand retention',
        text: 'Each project retains up to 30 minutes or 60,000 raw traces. The dashboard lists the latest 100. Active incidents and the latest 60 resolved incidents retain independent evidence. Accounts, session records, key digests and detector state also persist.',
      },
      {
        title: 'Create a backup',
        text: 'For a local Node installation, run npm run backup. With production Compose, run the first command and substitute the printed filename into the second. Move the copy to protected off-host storage.',
        language: 'Shell',
        code: 'docker compose -f compose.production.yaml exec -T faultlens npm run backup\ndocker compose -f compose.production.yaml cp faultlens:/app/data/backups/FILE.sqlite ./FILE.sqlite',
        note: 'Backups contain sensitive data. Encrypt them and restrict access. Copies inside the application volume still use server disk space.',
      },
      {
        title: 'Restore or roll back',
        text: 'Stop writes before restoring. Keep the current database and its WAL and SHM files together for rollback. Place the verified copy in a fresh data directory as faultlens.sqlite. For local testing select the copy with FAULTLENS_DB. Start a compatible build, check readiness and inspect the projects and incidents. A restored snapshot also restores key and session state at backup time.',
      },
    ],
  },
  {
    slug: 'troubleshooting',
    group: 'Operate',
    title: 'Troubleshooting',
    intro: 'Check the receiver response, the selected project and the timestamps of incoming requests.',
    sections: [
      {
        title: 'No services appear',
        text: 'Check that a request arrived in the selected window. Compare the project name and key suffix in Connect. Confirm the system clock is accurate. A container’s loopback address refers to itself, so choose an endpoint reachable from the exporter.',
      },
      {
        title: 'HTTP 401 or 403',
        text: 'For a 401 at /v1/traces, verify the x-faultlens-key header and check for revoked keys. For a 403 on the website, check that the proxy preserves Host and that FAULTLENS_ORIGIN matches the public origin.',
      },
      {
        title: 'HTTP 400 or 415',
        text: 'Use application/x-protobuf for OTLP/HTTP protobuf or application/json for JSON. Disable compression or use gzip. Confirm the endpoint ends in /v1/traces. For JSON, check resourceSpans, scopeSpans and hexadecimal IDs. Split large batches if you receive HTTP 413.',
      },
      {
        title: 'Dashboard keeps reconnecting',
        text: 'Check /api/health. Verify the proxy forwards /live with the WebSocket upgrade and original Host. Refresh and sign back in if the session expired. If writes fail, check available disk space and permissions on the data volume.',
      },
    ],
  },
]
export const href = (g: Guide) => '/docs' + (g.slug ? '/' + g.slug : '')
export const anchor = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-$/, '')
