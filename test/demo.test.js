import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { Monitor, decode } from '../server/monitor.js'
import { startDemo } from '../server/demo.js'
import { analyze } from '../src/diagnosis.js'

test(
  'real demo HTTP calls export OTLP traces, detect a timeout and recover',
  { timeout: 30000 },
  async (t) => {
    const store = new Monitor()
    const receiver = http.createServer(async (req, res) => {
      let data = ''
      for await (const chunk of req) data += chunk
      store.add(decode(JSON.parse(data)))
      res.setHeader('content-type', 'application/json')
      res.end('{}')
    })
    await new Promise((resolve, reject) =>
      receiver.once('error', reject).listen(0, '127.0.0.1', resolve),
    )
    const demo = await startDemo(
      store,
      'http://127.0.0.1:' + receiver.address().port + '/v1/traces',
      false,
    )
    t.after(async () => {
      await demo.close()
      receiver.close()
    })
    async function until(check) {
      const end = Date.now() + 12000
      while (Date.now() < end) {
        await delay(100)
        store.tick()
        if (check()) return
      }
      assert.fail('Expected telemetry did not arrive')
    }
    demo.fault = 'database'
    await until(() => store.incidents.some((i) => i.service === 'PostgreSQL'))
    const incident = store.incidents.find((i) => i.service === 'PostgreSQL')
    assert.deepEqual(incident.path, ['API Gateway', 'Users', 'PostgreSQL'])
    assert.equal(analyze(incident).id, 'db-timeout')
    demo.fault = 'none'
    await until(() => incident.end)
    assert.equal(store.snapshot(1).services.length, 7)
  },
)
