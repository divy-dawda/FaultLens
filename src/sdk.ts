import { name, version } from '../packages/node/package.json'

// Use the exact tested artifact until registry ownership and publication are verified.
export const sdkInstall = (origin = 'https://faultlens-production.up.railway.app') =>
  'npm install ' + origin + '/faultlens-node-' + version + '.tgz'
export const sdkStart = 'node --env-file=.env --import ' + name + '/register server.js'
