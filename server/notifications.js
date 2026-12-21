import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { ApiError } from './accounts.js'

const urls = {
  slack: /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/,
  discord: /^https:\/\/discord\.com\/api\/webhooks\/[0-9]+\/[A-Za-z0-9._-]+$/,
}

function validate(channel, url) {
  if (
    typeof url !== 'string' ||
    url.length > 512 ||
    !urls[channel].test(url) ||
    new URL(url).href !== url
  )
    throw new ApiError(400, 'Use the original ' + channel + ' webhook URL without query parameters.')
}

// The private volume holds the key separately from SQLite and its backups.
export class Webhooks {
  constructor(file) {
    this.file = file
  }

  key(create) {
    if (this.secret) return this.secret
    if (this.file === ':memory:') return (this.secret = randomBytes(32))
    const path = this.file + '.alerts.key'
    try {
      this.secret = readFileSync(path)
    } catch (error) {
      if (!create || error.code !== 'ENOENT') throw error
      const key = randomBytes(32)
      writeFileSync(path, key, { flag: 'wx', mode: 0o600 })
      this.secret = key
    }
    return this.secret
  }

  seal(project, channel, url) {
    validate(channel, url)
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key(true), iv)
    cipher.setAAD(Buffer.from(project + ':' + channel))
    const data = Buffer.concat([cipher.update(url), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
  }

  open(project, channel, encrypted) {
    const data = Buffer.from(encrypted, 'base64')
    const cipher = createDecipheriv('aes-256-gcm', this.key(false), data.subarray(0, 12))
    cipher.setAAD(Buffer.from(project + ':' + channel))
    cipher.setAuthTag(data.subarray(12, 28))
    const url = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString()
    validate(channel, url)
    return url
  }
}

// Never send traces, span names, exception messages, keys or arbitrary links.
const label = (value) =>
  value
    .replace(/[^\p{L}\p{N} _-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'Unnamed'
export function notification(origin, job) {
  const event = { opened: 'Incident detected', resolved: 'Incident resolved', test: 'Test alert' }[
    job.phase
  ]
  const subject = 'FaultLens · ' + event
  const lines = [subject, 'Project · ' + label(job.name)]
  let link = origin + '/app#incidents?project=' + job.project
  if (job.phase === 'test') lines.push('Your notification channel is connected.')
  else {
    const info = JSON.parse(job.summary)
    lines.push(
      job.incident + ' · ' + label(info.service) + (info.critical ? ' errors' : ' latency'),
      info.hits + ' affected requests · ' + info.ms + ' ms at detection',
      new Date(info.at).toISOString(),
    )
    link += '&incident=' + job.incident
  }
  return { subject, text: [...lines, link].join('\n'), link, lines }
}

export async function webhook(channel, url, message) {
  const slack = channel === 'slack'
  const payload = slack
    ? {
        text: message.subject,
        blocks: [
          {
            type: 'section',
            text: { type: 'plain_text', text: message.lines.join('\n'), emoji: false },
          },
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: '<' + message.link.replaceAll('&', '&amp;') + '|Open FaultLens>',
            },
          },
        ],
      }
    : { content: message.text, allowed_mentions: { parse: [] }, flags: 4 }
  const response = await fetch(slack ? url : url + '?wait=true', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  })
  await response.body?.cancel()
  return response.status
}
