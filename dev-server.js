import { resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createServer, normalizePath } from 'vite'

const args = process.argv.slice(2)
const projectRoot = fileURLToPath(new URL('.', import.meta.url))

if (args.length) {
  const viteBin = new URL('bin/vite.js', import.meta.resolve('vite/package.json'))
  const vite = spawn(process.execPath, [fileURLToPath(viteBin), ...args], { stdio: 'inherit', cwd: projectRoot })
  vite.on('exit', (code) => { process.exitCode = code ?? 1 })
} else {
  const server = await createServer({ root: projectRoot, server: { open: '/login' } })
  const { host, port } = server.config.server
  const url = `http://${host}:${port}`

  try {
    await server.listen()
    server.printUrls()
  } catch (error) {
    await server.close()
    if (error.message !== `Port ${port} is already in use`) throw error

    const appPath = JSON.stringify(normalizePath(resolve(server.config.root, 'src/App.jsx')))
    const response = await fetch(`${url}/src/App.jsx`, {
      redirect: 'error',
      signal: AbortSignal.timeout(2000),
    }).catch(() => null)

    if (!response?.ok || !(await response.text()).includes(appPath)) throw error
    console.log(`EduControl frontend is already running at ${url}/`)
    server.resolvedUrls = { local: [`${url}/`], network: [] }
    server.openBrowser()
  }
}
