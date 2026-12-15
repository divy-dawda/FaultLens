import { renderToString } from 'react-dom/server'
import { Site, meta, routes } from './Site'
export { routes }
export const render = (path: string) => ({
  ...meta(path),
  body: renderToString(<Site path={path} />),
})
