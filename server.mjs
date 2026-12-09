import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createReadStream } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { initialProjects } from './seed.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const maxFileSize = 50 * 1024 * 1024
const maxRequestSize = Math.ceil(maxFileSize * 4 / 3) + 8192
const staticFiles = {
  '/': ['index.html', 'text/html'],
  '/app.css': ['app.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript']
}

class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function reply(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(body))
}

async function readBody(request) {
  if ((request.headers['content-type'] || '').split(';')[0] !== 'application/json') {
    throw new RequestError(415, '请使用页面上的表单操作。')
  }
  if (Number(request.headers['content-length']) > maxRequestSize) {
    throw new RequestError(413, '单个文档最多 50 MB。')
  }
  let size = 0
  const chunks = []
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxRequestSize) {
      request.resume()
      throw new RequestError(413, '单个文档最多 50 MB。')
    }
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error()
    return value
  } catch {
    throw new RequestError(400, '提交内容格式有误。')
  }
}

function field(value, label, max, required = true) {
  const result = typeof value === 'string' ? value.trim() : ''
  if ((required && !result) || result.length > max) {
    throw new RequestError(400, label + '请填写 ' + (required ? '1–' : '最多 ') + max + ' 个字符。')
  }
  return result
}

function webUrl(value) {
  try {
    const url = new URL(typeof value === 'string' ? value.trim() : '')
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.href.length > 4000) throw new Error()
    return url.href
  } catch {
    throw new RequestError(400, '请粘贴以 https:// 或 http:// 开头的链接。')
  }
}

export function createPlatform(directory = join(root, 'data')) {
  const statePath = join(directory, 'projects.json')
  const uploadPath = join(directory, 'files')
  mkdirSync(uploadPath, { recursive: true })

  function save(projects) {
    const temporary = statePath + '.tmp'
    writeFileSync(temporary, JSON.stringify(projects, null, 2), 'utf8')
    renameSync(temporary, statePath)
  }

  function load() {
    return JSON.parse(readFileSync(statePath, 'utf8'))
  }

  try {
    load()
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    save(initialProjects)
  }

  return createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    try {
      const host = request.headers.host
      if (host !== '127.0.0.1:' + request.socket.localPort) throw new RequestError(403, '请使用本机启动地址。')
      const origin = request.headers.origin
      if (origin && origin !== 'http://' + host) throw new RequestError(403, '请在平台页面内操作。')
      const path = new URL(request.url, 'http://' + host).pathname
      const method = request.method
      if (method === 'GET' && Object.hasOwn(staticFiles, path)) {
        const [file, contentType] = staticFiles[path]
        response.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
        response.writeHead(200, { 'Content-Type': contentType + '; charset=utf-8' })
        response.end(readFileSync(join(root, 'public', file)))
        return
      }
      if (method === 'GET' && path === '/api/projects') return reply(response, 200, load())

      const fileMatch = /^\/api\/files\/([a-f0-9-]{36})$/.exec(path)
      if (method === 'GET' && fileMatch) {
        const file = load().flatMap(p => p.steps).flatMap(s => s.resources).find(r => r.kind === 'file' && r.id === fileMatch[1])
        if (!file) throw new RequestError(404, '这个文档已移除。')
        const data = createReadStream(join(uploadPath, file.id))
        data.on('error', () => {
          if (response.headersSent) response.destroy()
          else reply(response, 404, { error: '文档文件不存在。' })
        })
        response.on('close', () => data.destroy())
        data.on('open', () => {
          response.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': file.size,
            'Content-Disposition': "attachment; filename=download; filename*=UTF-8''" +
              encodeURIComponent(file.filename).replace(/['()*]/g, ch => '%' + ch.charCodeAt(0).toString(16))
          })
          data.pipe(response)
        })
        return
      }

      const route = /^\/api\/projects(?:\/([a-z0-9-]+)\/steps(?:\/([a-z0-9-]+)\/resources(?:\/([a-z0-9-]+))?)?)?$/.exec(path)
      if (!route || !['POST', 'DELETE'].includes(method)) throw new RequestError(404, '未找到该页面。')
      const [, projectId, stepId, resourceId] = route
      const body = await readBody(request)
      const projects = load()
      if (method === 'POST' && !projectId) {
        const project = {
          id: randomUUID(), name: field(body.name, '项目名称', 60),
          description: field(body.description, '项目说明', 300, false), steps: []
        }
        projects.push(project)
        save(projects)
        return reply(response, 201, project)
      }
      const project = projects.find(item => item.id === projectId)
      if (!project) throw new RequestError(404, '找不到这个项目。')
      if (method === 'POST' && !stepId) {
        const step = {
          id: randomUUID(), name: field(body.name, '流程名称', 60),
          description: field(body.description, '流程说明', 500, false), resources: []
        }
        project.steps.push(step)
        save(projects)
        return reply(response, 201, step)
      }
      const step = project.steps.find(item => item.id === stepId)
      if (!step) throw new RequestError(404, '找不到这个流程。')
      if (method === 'DELETE' && resourceId) {
        const index = step.resources.findIndex(item => item.id === resourceId)
        if (index === -1) throw new RequestError(404, '这个资料已移除。')
        const [removed] = step.resources.splice(index, 1)
        save(projects)
        if (removed.kind === 'file') {
          try { rmSync(join(uploadPath, removed.id), { force: true }) } catch (error) { console.error(error) }
        }
        return reply(response, 200, { ok: true })
      }
      if (method !== 'POST' || resourceId) throw new RequestError(404, '未找到该操作。')

      const resource = { id: randomUUID(), kind: body.kind, name: field(body.name, '资料名称', 160) }
      if (body.kind === 'link') {
        resource.url = webUrl(body.url)
        step.resources.push(resource)
        save(projects)
      } else if (body.kind === 'file') {
        resource.filename = field(body.filename, '文件名', 260)
        if (typeof body.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.data)) throw new RequestError(400, '请选择有效文档。')
        const bytes = Buffer.from(body.data, 'base64')
        if (bytes.length > maxFileSize) throw new RequestError(413, '单个文档最多 50 MB。')
        resource.size = bytes.length
        const destination = join(uploadPath, resource.id)
        writeFileSync(destination, bytes, { flag: 'wx' })
        try {
          step.resources.push(resource)
          save(projects)
        } catch (error) {
          rmSync(destination, { force: true })
          throw error
        }
      } else {
        throw new RequestError(400, '请选择添加链接或上传文档。')
      }
      return reply(response, 201, resource)
    } catch (error) {
      if (!(error instanceof RequestError)) console.error(error)
      return reply(response, error.status || 500, { error: error.status ? error.message : '平台暂时无法保存或读取，请检查 H 盘后重试。' })
    }
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = 4317
  const url = 'http://127.0.0.1:' + port
  const open = () => {
    if (process.argv.includes('--open')) {
      execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], error => {
        if (error) console.log('Open ' + url + ' in your browser.')
      })
    }
  }
  const server = createPlatform()
  server.on('error', async error => {
    if (error.code === 'EADDRINUSE') {
      try {
        const response = await fetch(url + '/')
        if (response.ok && (await response.text()).includes('<title>稻谷项目操作平台</title>')) {
          open()
          return
        }
      } catch {}
    }
    console.error(error)
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', () => {
    console.log('Daogu workspace: ' + url)
    open()
  })
}
