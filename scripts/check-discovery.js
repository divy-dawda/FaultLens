// Install the packed SDK in a fresh project under data/sdk-test (see checks.yml).
// Keep this fixture separate from the application and its production image.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createServer as tcp } from 'node:net'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'
import { Monitor, decode } from '../server/monitor.js'

const cwd = 'data/sdk-test'
const { name, version } = JSON.parse(readFileSync('packages/node/package.json', 'utf8'))
const installed = cwd + '/node_modules/' + name
assert.equal(JSON.parse(readFileSync(installed + '/package.json', 'utf8')).version, version)
assert.deepEqual(readFileSync(installed + '/register.mjs'), readFileSync('packages/node/register.mjs'))
for (const mode of ['module', 'commonjs']) {
  const monitor = new Monitor(0)
  const receive = createServer(async (req, res) => {
    assert.equal(req.headers['x-faultlens-key'], 'fixture-key')
    let body = ''
    for await (const chunk of req) body += chunk
    assert.doesNotMatch(body, /fixture-key|private|sensitive/i)
    monitor.add(decode(JSON.parse(body)))
    res.end('{}')
  })
  const api = createServer((_, res) => {
    res.writeHead(503)
    res.end('private')
  })
  // Minimal RESP replies for the real ioredis driver's startup and GET.
  const cache = tcp((socket) =>
    socket.on('data', (chunk) => {
      for (const [, cmd] of chunk.toString().matchAll(/\*\d+\r\n\$\d+\r\n(\w+)/g)) {
        socket.write(cmd.toLowerCase() === 'get' ? '$2\r\nok\r\n' : '+OK\r\n')
      }
    }),
  )
  const servers = [receive, api, cache]
  try {
    for (const server of servers) {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
    }
    const imports =
      mode === 'module'
        ? "import express from 'express';import Redis from 'ioredis';import http from 'node:http'"
        : "const express=require('express'),Redis=require('ioredis'),http=require('node:http')"
    const source = `${imports}
      const app=express()
      const redis=new Redis({port:${cache.address().port},enableReadyCheck:false})
      app.get('/orders/:id',async function order(req,res){
        await redis.get('sensitive')
        await new Promise((resolve,reject)=>{
          http.get({hostname:'custom.example',port:${api.address().port},path:'/private',family:4,
            lookup:(_,opts,done)=>done(null,'127.0.0.1',4)},r=>{r.resume();r.on('end',resolve)}).on('error',reject)
        })
        const {recordError}=await import('${name}')
        recordError(new Error('sensitive'))
        res.end('ok')
        redis.disconnect()
        server.close(async () => {
          const root=await import('${name}')
          const preload=await import('${name}/register')
          if (!root.sdk || root.sdk!==preload.sdk) throw Error('Expected one SDK instance')
          await Promise.all([root.shutdown(),preload.shutdown()])
        })
      })
      const server=app.listen(0,'127.0.0.1',()=>console.log(server.address().port))
    `
    const file = 'source-fixture.' + (mode === 'module' ? 'mjs' : 'cjs')
    writeFileSync(cwd + '/' + file, source)
    const child = spawn(process.execPath, ['--import', name + '/register', file], {
      cwd,
      timeout: 25000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'inherit'],
      env: {
        ...process.env,
        FAULTLENS_KEY: 'fixture-key',
        FAULTLENS_SERVICE_NAME: 'shop',
        FAULTLENS_SOURCE_ROOT: '.',
        FAULTLENS_COMMIT_SHA: 'a'.repeat(40),
        OTEL_BSP_SCHEDULE_DELAY: '30000',
        FAULTLENS_ENDPOINT: 'http://127.0.0.1:' + receive.address().port + '/v1/traces',
      },
    })
    const exit = once(child, 'exit')
    try {
      const [port] = await Promise.race([
        once(child.stdout, 'data'),
        exit.then(() => {
          throw Error('App failed to start')
        }),
      ])
      const response = await fetch(
        'http://127.0.0.1:' + Number(port) + '/orders/private?token=sensitive',
      )
      assert.equal(await response.text(), 'ok')
      assert.equal((await exit)[0], 0)
      const view = monitor.snapshot(1)
      assert.equal(view.count, 1)
      assert.equal(view.traces[0].root.name, 'GET /orders/:id')
      assert.deepEqual(view.links, [
        ['shop', 'Redis'],
        ['shop', 'custom.example'],
      ])
      assert.equal(view.services.find((s) => s.name === 'custom.example').calls.errors, 1)
      const call = view.traces[0].spans.find((s) => s.service === 'custom.example').source
      assert.equal(call?.path, file)
      assert.equal(call.line, source.split('\n').findIndex((line) => line.includes('http.get(')) + 1)
      assert.equal(call.service, 'shop')
      assert.equal(call.sha, 'a'.repeat(40))
      assert.equal(call.kind, 'call')
      const exception = view.traces[0].root.source
      assert.equal(exception?.kind, 'exception')
      assert.equal(
        exception.line,
        source.split('\n').findIndex((line) => line.includes('recordError(new')) + 1,
      )
      console.log(mode + ' discovery passed')
    } finally {
      if (child.exitCode === null) child.kill()
    }
  } finally {
    for (const server of servers) server.close()
  }
}
const disabled = spawn(
  process.execPath,
  [
    '--input-type=module',
    '-e',
    `import {sdk,shutdown} from '${name}/register'; if (sdk) throw Error('SDK should be disabled'); await shutdown()`,
  ],
  {
    cwd,
    windowsHide: true,
    stdio: 'inherit',
    env: {
      ...process.env,
      FAULTLENS_ENABLED: 'false',
      FAULTLENS_KEY: 'fixture-key',
      FAULTLENS_ENDPOINT: 'http://localhost:4173/v1/traces',
    },
  },
)
assert.equal((await once(disabled, 'exit'))[0], 0)
console.log('Disabled SDK passed')
