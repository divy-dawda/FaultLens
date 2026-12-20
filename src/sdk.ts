import { name, version } from '../packages/node/package.json'

export const sdkInstall = 'npm install ' + name
export const sdkArchive = '/faultlens-node-' + version + '.tgz'
export const sdkStart = 'node --env-file=.env --import ' + name + '/register server.js'
