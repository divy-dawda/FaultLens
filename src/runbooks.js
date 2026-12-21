// Hand-labeled examples for the local classifier. Each example describes a
// signal, not a verified underlying fault. Advice stays conditional.
export const patterns = [
  {
    id: 'unattributed',
    examples: ['latency uncovered', 'latency uncovered service', 'latency uncovered local'],
    title: 'Time outside recorded dependencies',
    check:
      'Compare the trace with a healthy request on this route. Check for uninstrumented I/O, queue delays and CPU-intensive work between spans.',
    fix: 'Add timing spans around the largest gaps first. If profiling confirms blocking work, move it off the request path or reduce its cost.',
    verify:
      'Confirm the missing time is accounted for and compare end-to-end latency for the same workload.',
  },
  {
    id: 'pool',
    examples: [
      'connection pool exhausted',
      'pool timeout acquiring connection',
      'database pool connection timeout',
      'connection checkout timeout',
      'too many connections',
      'wait queue timeout pool',
      'connection pool full',
    ],
    title: 'Connection pool pressure',
    check:
      'Compare connection checkout time, busy connections and waiters with the pool limit. Look for long transactions or connections held after a request ends.',
    fix: 'If waits are high, release connections on every exit path and shorten transactions. Confirm database capacity before changing pool size.',
    verify:
      'Check that checkout waits fall and busy connections return to their usual range under comparable load.',
  },
  {
    id: 'db-timeout',
    examples: [
      'database connection timeout',
      'database server selection timeout',
      'database query timeout',
      'database timeout',
      'database operation deadline exceeded',
    ],
    title: 'Database deadline exceeded',
    check:
      'Separate time spent acquiring a connection from query execution. Check server reachability, lock waits and slow operations at the incident time.',
    fix: 'If checkout dominates, shorten connection holds. If execution dominates, review the query plan and reduce the rows scanned. A timeout alone cannot establish pool exhaustion.',
    verify:
      'Compare checkout and execution times separately and confirm the operation completes within its deadline.',
  },
  {
    id: 'dns',
    examples: [
      'enotfound',
      'eai again',
      'name resolution failed',
      'unknown host',
      'dns lookup failed',
      'no such host',
      'getaddrinfo enotfound',
    ],
    title: 'Service name lookup failed',
    check:
      'Compare the configured hostname with service discovery and check resolver errors from the affected runtime.',
    fix: 'Correct a stale hostname or restore the resolver configuration if lookups fail from that runtime.',
    verify:
      'Confirm the intended hostname resolves consistently and the client reaches the expected service.',
  },
  {
    id: 'refused',
    examples: ['econnrefused', 'connection refused', 'connect refused', 'actively refused connection'],
    title: 'Connection refused',
    check:
      'Check the destination host and port against the listener and inspect instance readiness at the failure time.',
    fix: 'Correct a mismatched port or remove unready instances from routing until their listeners are available.',
    verify: 'Confirm new connections succeed from the same caller across all serving instances.',
  },
  {
    id: 'reset',
    examples: ['econnreset', 'connection reset by peer', 'socket hang up', 'broken pipe', 'epipe'],
    title: 'Connection interrupted',
    check: 'Compare resets with instance restarts, proxy idle timeouts and reuse of pooled connections.',
    fix: 'If failures follow idle periods, retire stale connections before the upstream idle deadline. If they coincide with a rollout, check connection draining.',
    verify: 'Check both new and reused connections through an idle period and confirm resets stop.',
  },
  {
    id: 'timeout',
    examples: [
      'timeout',
      'connection timeout',
      'etimedout',
      'deadline exceeded',
      'socket timeout',
      'http408',
      'http504',
      'gateway timeout',
    ],
    title: 'A request exceeded its deadline',
    check:
      'Compare client deadlines with upstream latency and queue time. Check which hop stopped responding first.',
    fix: 'Reduce work on the slow hop or queue nonessential work. Align caller deadlines with the request budget and bound any retries.',
    verify: 'Confirm tail latency stays inside the client deadline and timeout errors subside.',
  },
  {
    id: 'throttle',
    examples: [
      'http429',
      'http429 too many requests',
      'rate limit exceeded',
      'too many requests',
      'quota exceeded',
      'throttled',
    ],
    title: 'Request throttling',
    check:
      'Check the upstream quota, recent request bursts and any Retry-After response header. Look for retries amplifying the burst.',
    fix: 'Limit concurrent calls and honor the provider’s retry delay. Add bounded backoff with jitter only for safe retries.',
    verify: 'Confirm throttling stops without a growing backlog or duplicate operations.',
  },
  {
    id: 'access',
    examples: [
      'http401',
      'http403',
      'unauthorized',
      'forbidden',
      'access denied',
      'invalid credentials',
      'authentication failed',
      'permission denied',
    ],
    title: 'Access was rejected',
    check:
      'Check the deployed identity, credential expiry and required permissions for this operation. Keep credential values out of traces.',
    fix: 'Correct the credential reference or request the specific missing permission. Avoid retrying unchanged rejected requests.',
    verify: 'Confirm the intended identity can complete this operation with the expected permissions.',
  },
  {
    id: 'invalid',
    examples: [
      'http400',
      'http404',
      'http405',
      'http415',
      'http422',
      'bad request',
      'unprocessable entity',
      'method not allowed',
      'route not found',
    ],
    title: 'Request or route mismatch',
    check:
      'Compare the method, route, resource and payload schema with a successful request. Check for recent API version changes.',
    fix: 'Correct the mismatched input or route at the caller. Handle expected missing resources separately from unexpected failures.',
    verify:
      'Test a representative valid request and confirm invalid inputs still receive the expected response.',
  },
  {
    id: 'http-server',
    examples: [
      'http500',
      'http502',
      'http503',
      'http5xx',
      'service unavailable',
      'bad gateway',
      'internal server error',
      'http503 service unavailable',
    ],
    title: 'Server-side HTTP failure',
    check:
      'Correlate the failing span with service logs, instance health and recent releases. For an external provider, check its status and response category.',
    fix: 'If a release introduced the failure, review a rollback. For a provider outage, limit concurrency and use a fallback where safe. Avoid replaying writes without idempotency protection.',
    verify:
      'Confirm successful responses return on the same route and upstream callers recover without duplicate writes.',
  },
  {
    id: 'db-failure',
    examples: ['database error', 'database failure', 'database operation failed'],
    title: 'Database operation failure',
    check:
      'Check the database error category and compare failures across operations. Look for connection, constraint or permission errors.',
    fix: 'Correct the failing operation or connection configuration once the error category is known. Avoid retrying permanent errors.',
    verify:
      'Confirm the operation succeeds with representative inputs and the connection remains healthy.',
  },
  {
    id: 'db-repeat',
    examples: [
      'database latency repeated',
      'database repeated calls latency',
      'repeated database latency cumulative',
    ],
    title: 'Repeated database round trips',
    check:
      'Compare the number of calls with the number of records returned. Look for a query inside a loop or duplicate lookups under one caller.',
    fix: 'If calls scale with record count, batch the lookups or fetch related records together. Reuse duplicate results within the request.',
    verify:
      'Compare call counts and total database time for the same result size and check that results are unchanged.',
  },
  {
    id: 'db-latency',
    examples: ['database latency', 'database slow latency', 'database query latency'],
    title: 'Database wait or slow execution',
    check:
      'Compare the operation’s execution plan, rows examined, lock waits and connection acquisition time with a healthy request.',
    fix: 'If scans dominate, test a more selective query or index. If waits dominate, shorten the blocking transaction or connection hold.',
    verify: 'Compare execution time and lock waits for equivalent queries before and after the change.',
  },
  {
    id: 'cache',
    examples: [
      'cache latency',
      'cache failure',
      'cache error',
      'cache timeout',
      'cache latency repeated',
    ],
    title: 'Cache access degradation',
    check:
      'Compare command latency, eviction rate and connection waits with the incident window. Check for unusually large values or blocking commands.',
    fix: 'If commands are expensive, reduce value size or split large operations. For a burst of cache misses, coalesce concurrent loads for the same key.',
    verify: 'Check cache latency and hit rate together with downstream database load.',
  },
  {
    id: 'remote',
    examples: [
      'api latency',
      'rpc latency',
      'api latency repeated',
      'rpc latency repeated',
      'rpc error',
      'api error',
    ],
    title: 'Remote call degradation',
    check:
      'Compare connection setup, response time and retry counts. Check the downstream service for a matching trace or outage.',
    fix: 'If redundant requests dominate, combine calls or cache safe reads. If the dependency is unavailable, bound waiting and use a safe fallback.',
    verify: 'Compare dependency latency and errors with the caller’s end-to-end response time.',
  },
  {
    id: 'queue',
    examples: [
      'messaging latency',
      'messaging error',
      'messaging latency repeated',
      'messaging failure',
    ],
    title: 'Messaging dependency degradation',
    check:
      'Check broker availability, publish acknowledgements, consumer lag and redelivery counts for the affected operation.',
    fix: 'If consumers fall behind, remove slow processing or adjust concurrency within downstream capacity. Isolate repeatedly failing messages for review.',
    verify: 'Confirm lag drains and redeliveries return to normal without duplicate processing.',
  },
]

export const unknown = {
  id: 'unknown',
  title: 'Cause still uncertain',
  check:
    'Compare this request with a successful trace for the same operation. Check application logs at the recorded time and look for missing child spans.',
  fix: 'Capture the failing dependency, a sanitized error category and timing before changing configuration. Add trace propagation across any missing hops.',
  verify:
    'Confirm the next trace includes the suspected operation and compare its outcome with the caller’s response.',
}
