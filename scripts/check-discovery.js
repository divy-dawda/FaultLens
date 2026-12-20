// Install the connector's dependencies under data/node-check (see checks.yml).
// Keep this fixture separate from the application and its production image.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createServer as tcp } from 'node:net'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync } from 'node:fs'
import { Monitor, decode } from '../server/monitor.js'

const cwd = 'data/node-check'
copyFileSync('public/faultlens-node.mjs', cwd + '/faultlens-node.mjs')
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
      app.get('/orders/:id',async(req,res)=>{
        await redis.get('sensitive')
        await new Promise((resolve,reject)=>{
          http.get({hostname:'custom.example',port:${api.address().port},path:'/private',family:4,
            lookup:(_,opts,done)=>done(null,'127.0.0.1',4)},r=>{r.resume();r.on('end',resolve)}).on('error',reject)
        })
        res.end('ok')
        redis.disconnect()
        server.close()
      })
      const server=app.listen(0,'127.0.0.1',()=>console.log(server.address().port))
    `
    const child = spawn(
      process.execPath,
      ['--import', './faultlens-node.mjs', '--input-type=' + mode, '-e', source],
      {
        cwd,
        timeout: 25000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'inherit'],
        env: {
          ...process.env,
          FAULTLENS_KEY: 'fixture-key',
          FAULTLENS_SERVICE_NAME: 'shop',
          FAULTLENS_ENDPOINT: 'http://127.0.0.1:' + receive.address().port + '/v1/traces',
        },
      },
    )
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
      console.log(mode + ' discovery passed')
    } finally {
      if (child.exitCode === null) child.kill()
    }
  } finally {
    for (const server of servers) server.close()
  }
}
