import { createServer } from 'vite'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
const template = await readFile('dist/index.html', 'utf8')
const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
})
try {
  const { routes, render } = await vite.ssrLoadModule('/src/site/render.tsx')
  await writeFile('dist/routes.json', JSON.stringify(routes))
  for (const path of routes) {
    const { title, description, body } = render(path)
    const head =
      '<title>' +
      escape(title) +
      '</title>\n<meta name="description" content="' +
      escape(description) +
      '"/>\n<meta property="og:title" content="' +
      escape(title) +
      '"/>\n<meta property="og:description" content="' +
      escape(description) +
      '"/>'
    const html = template
      .replace(/<title>.*?<\/title>/, () => head)
      .replace('<div id="root"></div>', () => '<div id="root">' + body + '</div>')
    if (!html.includes('<h1')) throw Error('Missing page ' + path)
    await mkdir('dist' + path, { recursive: true })
    await writeFile('dist' + path + '/index.html', html)
  }
  console.log('Pre-rendered ' + routes.length + ' public pages')
} finally {
  await vite.close()
}
