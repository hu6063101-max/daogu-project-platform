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

function matchesOrder(order, ids) {
  return Array.isArray(order) && order.length === ids.size &&
    new Set(order).size === ids.size && order.every(id => ids.has(id))
}

const revisionStepId = 'revision-feedback'
const revisionProjects = new Set(['domestic', 'overseas', 'pugc'])

function screenshotType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png'
  if (bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  return undefined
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

  let existing
  try {
    existing = load()
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const projects = existing ?? structuredClone(initialProjects)
  const unpaged = projects.filter(project => ['domestic', 'overseas'].includes(project.id) && !project.shows)
  for (const project of unpaged) {
    project.shows = [{ id: 'first', name: '', batch: '' }]
  }
  const overseas = projects.find(project => project.id === 'overseas')
  const legacyLearning = overseas?.steps.find(step => step.id === 'standards')
  if (legacyLearning && !overseas.learning) {
    overseas.learning = legacyLearning
    overseas.steps = overseas.steps.filter(step => step !== legacyLearning)
  }
  let classificationChanged = false
  const workflowEntryIds = new Set(['opc', 'global-scripts', 'credits', 'batch-07', 'collection', 'pugc-form'])
  for (const project of projects) {
    if (revisionProjects.has(project.id) && !project.steps.some(step => step.id === revisionStepId)) {
      project.steps.push({ id: revisionStepId, name: '修改意见', resources: [] })
      classificationChanged = true
    }
    if (!project.learning) {
      project.learning = { id: 'materials', name: '项目资料', resources: [] }
      classificationChanged = true
    }
    for (const step of project.steps) {
      if (Object.hasOwn(step, 'showId')) {
        delete step.showId
        classificationChanged = true
      }
      for (const resource of step.resources) {
        if (resource.kind === 'link' && resource.channel === undefined &&
            (workflowEntryIds.has(resource.id) || resource.name.includes('第七批剧集审核表格'))) {
          resource.channel = true
          classificationChanged = true
        }
      }
    }
  }
  if (!existing || unpaged.length || legacyLearning || classificationChanged) save(projects)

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
        const file = load().flatMap(p => p.learning ? [...p.steps, p.learning] : p.steps).flatMap(s => s.resources).find(r => r.kind === 'file' && r.id === fileMatch[1])
        if (!file) throw new RequestError(404, '这个文档已移除。')
        const data = createReadStream(join(uploadPath, file.id))
        data.on('error', () => {
          if (response.headersSent) response.destroy()
          else reply(response, 404, { error: '文档文件不存在。' })
        })
        response.on('close', () => data.destroy())
        data.on('open', () => {
          response.writeHead(200, {
            'Content-Type': file.imageType || 'application/octet-stream',
            'Content-Length': file.size,
            'Content-Disposition': (file.imageType ? 'inline' : 'attachment') + "; filename=download; filename*=UTF-8''" +
              encodeURIComponent(file.filename).replace(/['()*]/g, ch => '%' + ch.charCodeAt(0).toString(16))
          })
          data.pipe(response)
        })
        return
      }

      const route = /^\/api\/projects(?:\/([a-z0-9-]+)\/steps(?:\/([a-z0-9-]+)\/resources(?:\/([a-z0-9-]+))?)?)?$/.exec(path)
      const showRoute = /^\/api\/projects\/([a-z0-9-]+)\/shows(?:\/([a-z0-9-]+))?$/.exec(path)
      const trackingRoute = /^\/api\/projects\/([a-z0-9-]+)\/steps\/([a-z0-9-]+)\/(status|duration|notes)$/.exec(path)
      const materialOrderRoute = /^\/api\/projects\/([a-z0-9-]+)\/materials\/order$/.exec(path)
      if ((!route && !showRoute && !trackingRoute && !materialOrderRoute) || !['POST', 'PATCH', 'DELETE'].includes(method)) {
        throw new RequestError(404, '未找到该页面。')
      }
      const projectId = route?.[1] ?? showRoute?.[1] ?? trackingRoute?.[1] ?? materialOrderRoute?.[1]
      const [, , stepId, resourceId] = route ?? []
      const body = await readBody(request)
      const projects = load()
      if (method === 'POST' && !projectId) {
        const project = {
          id: randomUUID(), name: field(body.name, '项目名称', 60),
          description: field(body.description, '项目说明', 300, false), steps: [],
          learning: { id: 'materials', name: '项目资料', resources: [] }
        }
        projects.push(project)
        save(projects)
        return reply(response, 201, project)
      }
      const project = projects.find(item => item.id === projectId)
      if (!project) throw new RequestError(404, '找不到这个项目。')
      if (materialOrderRoute) {
        if (method !== 'PATCH') throw new RequestError(404, '未找到该操作。')
        const { resourceIds, showId } = body
        if (project.shows ? !project.shows.some(show => show.id === showId) : showId != null) {
          throw new RequestError(404, '找不到这部剧。')
        }
        const materials = [project.learning, ...project.steps].filter(item => item.id !== revisionStepId)
          .flatMap(item => item.resources)
          .filter(resource => !resource.channel)
        const visibleIds = new Set(materials.filter(resource => !resource.showId || resource.showId === showId)
          .map(resource => resource.id))
        if (!matchesOrder(resourceIds, visibleIds)) {
          throw new RequestError(400, '资料列表已变化，请刷新页面后重新排序。')
        }
        const remaining = new Set(materials.map(resource => resource.id))
        const order = (project.materialOrder || []).filter(id => remaining.delete(id)).concat([...remaining])
        let index = 0
        project.materialOrder = order.map(id => visibleIds.has(id) ? resourceIds[index++] : id)
        save(projects)
        return reply(response, 200, project.materialOrder)
      }
      if (trackingRoute) {
        const [, , id, kind] = trackingRoute
        const step = project.steps.find(item => item.id === id)
        if (method !== 'PATCH' || !step) {
          throw new RequestError(404, '找不到这个流程。')
        }
        const { status, showId, duration } = body
        const owner = project.shows ? project.shows.find(show => show.id === showId) : project
        if (!owner) throw new RequestError(404, '找不到这部剧。')
        if (kind === 'notes') {
          if (step.id !== revisionStepId) throw new RequestError(404, '该流程没有审核意见记录。')
          const { text } = body
          if (typeof text !== 'string' || text.length > 20000) {
            throw new RequestError(400, '审核意见最多 20000 个字符。')
          }
          if (text) owner.revisionNote = text
          else delete owner.revisionNote
          save(projects)
          return reply(response, 200, { text })
        }
        if (kind === 'duration') {
          if (duration !== null && (!duration || !Number.isFinite(duration.amount) || duration.amount < 0 ||
              !['minutes', 'hours', 'days'].includes(duration.unit))) {
            throw new RequestError(400, '请输入非负数字，并选择分钟、小时或天。')
          }
          owner.stepDurations ??= {}
          if (duration === null) delete owner.stepDurations[id]
          else owner.stepDurations[id] = { amount: duration.amount, unit: duration.unit }
          save(projects)
          return reply(response, 200, { duration: owner.stepDurations[id] ?? null })
        }
        if (!['not-started', 'in-progress', 'complete'].includes(status)) {
          throw new RequestError(400, '请选择有效的流程状态。')
        }
        owner.stepStatuses ??= {}
        if (status === 'not-started') delete owner.stepStatuses[id]
        else owner.stepStatuses[id] = status
        save(projects)
        return reply(response, 200, { status })
      }
      if (showRoute) {
        const showId = showRoute[2]
        const creating = method === 'POST' && !showId
        const editing = method === 'PATCH' && showId
        if (!project.shows || (!creating && !editing)) throw new RequestError(404, '未找到该剧目操作。')
        const details = {
          name: field(body.name, '剧名', 120),
          batch: field(body.batch, '批次', 60, false)
        }
        const show = creating ? { id: randomUUID() } : project.shows.find(item => item.id === showId)
        if (!show) throw new RequestError(404, '找不到这部剧。')
        Object.assign(show, details)
        if (creating) project.shows.push(show)
        save(projects)
        return reply(response, creating ? 201 : 200, show)
      }
      if (method === 'POST' && !stepId) {
        const step = {
          id: randomUUID(), name: field(body.name, '流程名称', 60),
          description: field(body.description, '流程说明', 500, false), resources: []
        }
        project.steps.push(step)
        save(projects)
        return reply(response, 201, step)
      }
      if (method === 'PATCH' && !stepId) {
        const { stepIds } = body
        const stepsById = new Map(project.steps.map(step => [step.id, step]))
        if (!matchesOrder(stepIds, stepsById)) {
          throw new RequestError(400, '流程列表或顺序无效。请刷新页面后重试。')
        }
        project.steps = stepIds.map(id => stepsById.get(id))
        save(projects)
        return reply(response, 200, stepIds)
      }
      const step = project.steps.find(item => item.id === stepId) ||
        (project.learning?.id === stepId ? project.learning : undefined)
      if (!step) throw new RequestError(404, '找不到这个流程。')
      const { showId } = body
      if (showId != null && !project.shows?.some(show => show.id === showId)) {
        throw new RequestError(404, '找不到这部剧。')
      }
      const isRevision = step.id === revisionStepId
      if (method === 'PATCH' && !isRevision && resourceId && project.shows && showId !== undefined) {
        const resource = step.resources.find(item => item.id === resourceId)
        if (!resource) throw new RequestError(404, '这个资料已移除。')
        if (showId === null) delete resource.showId
        else resource.showId = showId
        save(projects)
        return reply(response, 200, resource)
      }
      if (method === 'DELETE' && resourceId) {
        const index = step.resources.findIndex(item => item.id === resourceId)
        if (index === -1) throw new RequestError(404, '这个资料已移除。')
        const [removed] = step.resources.splice(index, 1)
        if (project.materialOrder) project.materialOrder = project.materialOrder.filter(id => id !== removed.id)
        save(projects)
        if (removed.kind === 'file') {
          try { rmSync(join(uploadPath, removed.id), { force: true }) } catch (error) { console.error(error) }
        }
        return reply(response, 200, { ok: true })
      }
      if (method !== 'POST' || resourceId) throw new RequestError(404, '未找到该操作。')

      if (isRevision && project.shows && !showId) throw new RequestError(404, '找不到这部剧。')
      if (isRevision && body.kind !== 'file') throw new RequestError(400, '请选择审核截图。')
      const resource = { id: randomUUID(), kind: body.kind, name: field(body.name, '资料名称', 160) }
      if (showId != null) resource.showId = showId
      if (body.kind === 'link') {
        if (body.channel === true && step !== project.learning) resource.channel = true
        resource.url = webUrl(body.url)
        step.resources.push(resource)
        save(projects)
      } else if (body.kind === 'file') {
        resource.filename = field(body.filename, '文件名', 260)
        if (typeof body.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(body.data)) throw new RequestError(400, '请选择有效文档。')
        const bytes = Buffer.from(body.data, 'base64')
        if (bytes.length > maxFileSize) throw new RequestError(413, '单个文档最多 50 MB。')
        if (isRevision) {
          resource.imageType = screenshotType(bytes)
          if (!resource.imageType) throw new RequestError(400, '请选择 PNG、JPG 或 WebP 图片。')
        }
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
