import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createPlatform } from '../server.mjs'
import { initialProjects } from '../seed.mjs'

test('预设流程与项目资料在重启后保留，支持移除链接和文档', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'daogu-platform-'))
  let server
  async function start() {
    server = createPlatform(directory)
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    return 'http://127.0.0.1:' + server.address().port
  }
  async function close() {
    await new Promise(resolve => server.close(resolve))
    server = null
  }
  try {
    let base = await start()
    const read = async () => (await fetch(base + '/api/projects')).json()
    async function change(path, method, body, expected = 200) {
      const response = await fetch(base + path, {
        method, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
      assert.equal(response.status, expected, await response.clone().text())
      return response.json()
    }
    const defaults = await read()
    assert.deepEqual(defaults.map(p => p.name), ['下沉剧制作', '出海短剧', 'PUGC 原创'])
    assert.deepEqual(defaults.map(p => p.steps.length), [6, 6, 2])
    assert(defaults.every(p => p.steps.at(-1).name === '修改意见'))
    assert.equal(defaults[1].learning.resources[0].name, '海外标准链接')
    assert.equal(defaults[1].learning.resources[0].channel, undefined)
    assert.equal(defaults[0].steps[2].resources[0].channel, true)
    assert.equal(defaults[2].steps[0].resources[0].channel, true)
    assert.equal(defaults[0].steps[1].resources.length, 0)
    assert.equal(defaults[1].steps[3].resources.length, 0)
    assert.equal(defaults[1].steps[2].resources[0].url, defaults[0].steps[2].resources[0].url)
    assert.equal(defaults[1].steps[4].resources[0].url, defaults[0].steps[4].resources[0].url)

    const project = await change('/api/projects', 'POST', { name: '制作测试' }, 201)
    const steps = '/api/projects/' + project.id + '/steps'
    const step = await change(steps, 'POST', { name: '分镜确认', description: '看本周的表格' }, 201)
    const statusPath = steps + '/' + step.id + '/status'
    await change(statusPath, 'PATCH', { status: 'unknown' }, 400)
    await change(statusPath, 'PATCH', { status: 'in-progress' })
    await change(statusPath, 'PATCH', { status: 'complete' })
    const durationPath = steps + '/' + step.id + '/duration'
    await change(durationPath, 'PATCH', { duration: { amount: -1, unit: 'minutes' } }, 400)
    await change(durationPath, 'PATCH', { duration: { amount: 1, unit: 'seconds' } }, 400)
    await change(durationPath, 'PATCH', { duration: { amount: 1.5, unit: 'hours' } })
    const resources = steps + '/' + step.id + '/resources'
    const link = await change(resources, 'POST', { kind: 'link', name: '周表', url: 'https://example.com/form' }, 201)
    await change(resources, 'POST', { kind: 'link', name: '无效', url: 'javascript:alert(1)' }, 400)
    const data = Buffer.from('可下载的文档')
    const file = await change(resources, 'POST', {
      kind: 'file', name: '本周资料', filename: '资料.txt', data: data.toString('base64')
    }, 201)

    const materialPath = '/api/projects/' + project.id + '/materials/order'
    await change(materialPath, 'PATCH', { resourceIds: [file.id, file.id] }, 400)
    await change(materialPath, 'PATCH', { resourceIds: [file.id] }, 400)
    assert.deepEqual(await change(materialPath, 'PATCH', { resourceIds: [file.id, link.id] }), [file.id, link.id])
    const nextStep = await change(steps, 'POST', { name: '成片审核' }, 201)
    await change(steps, 'PATCH', { stepIds: [nextStep.id, nextStep.id] }, 400)
    await change(steps, 'PATCH', { stepIds: [nextStep.id, 'unrelated-step'] }, 400)
    await change(steps, 'PATCH', { stepIds: [nextStep.id] }, 400)
    assert.deepEqual((await read()).find(p => p.id === project.id).steps.map(s => s.id), [step.id, nextStep.id])
    const order = await change(steps, 'PATCH', { stepIds: [nextStep.id, step.id] })
    assert.deepEqual(order, [nextStep.id, step.id])

    await close()
    base = await start()
    const persisted = (await read()).find(p => p.id === project.id)
    assert.deepEqual(persisted.steps.map(s => s.id), [nextStep.id, step.id])
    assert.deepEqual(persisted.stepStatuses, { [step.id]: 'complete' })
    assert.deepEqual(persisted.stepDurations, { [step.id]: { amount: 1.5, unit: 'hours' } })
    await change(durationPath, 'PATCH', { duration: null })
    assert.deepEqual((await read()).find(p => p.id === project.id).stepDurations, {})
    assert.deepEqual(persisted.steps[1].resources, [link, file])
    assert.deepEqual(persisted.materialOrder, [file.id, link.id])
    assert.deepEqual((await read()).slice(0, 3), defaults)
    const download = await fetch(base + '/api/files/' + file.id)
    assert.equal(download.status, 200)
    assert.match(download.headers.get('content-disposition'), /attachment/)
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), data)
    await change(resources + '/' + link.id, 'DELETE', {})
    await change(resources + '/' + file.id, 'DELETE', {})
    assert.equal((await fetch(base + '/api/files/' + file.id)).status, 404)
    const afterRemoval = (await read()).find(p => p.id === project.id)
    assert.deepEqual(afterRemoval.steps[1].resources, [])
    assert.deepEqual(afterRemoval.materialOrder, [])
  } finally {
    if (server) await close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('剧目页共用原流程和通用资料，各自保存剧名、批次及专用链接', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'daogu-shows-'))
  const legacy = structuredClone(initialProjects)
  const domestic = legacy[0]
  const overseas = legacy[1]
  const oldLearning = overseas.learning
  overseas.steps.unshift(oldLearning)
  delete overseas.learning
  oldLearning.resources.push({ id: 'extra-reference', kind: 'link', name: '既有学习资料', url: 'https://example.com/learning' })
  domestic.steps.reverse()
  domestic.steps[0].showId = 'first'
  domestic.steps[0].resources.push({ id: 'batch-review', kind: 'link', name: '第七批剧集审核表格', url: 'https://example.com/batch' })
  await writeFile(join(directory, 'projects.json'), JSON.stringify(legacy))
  const server = createPlatform(directory)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + server.address().port
  async function request(path, method = 'GET', body, status = 200) {
    const response = await fetch(base + path, method === 'GET' ? {} : {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
    assert.equal(response.status, status, await response.clone().text())
    return response.json()
  }
  try {
    const before = await request('/api/projects')
    const first = before[0].shows[0]
    assert.equal(before[1].shows.length, 1)
    assert.deepEqual(before[1].steps.map(step => step.id), overseas.steps.slice(1).map(step => step.id).concat('revision-feedback'))
    assert.deepEqual(before[1].learning, oldLearning)
    await request('/api/projects/overseas/steps/standards/duration', 'PATCH', {
      showId: before[1].shows[0].id, duration: { amount: 1, unit: 'minutes' }
    }, 404)
    await request('/api/projects/overseas/steps/standards/resources', 'POST', {
      kind: 'link', name: '新增参考', url: 'https://example.com/reference'
    }, 201)
    assert.equal(before[2].shows, undefined)
    assert.deepEqual(before[0].steps.map(step => step.id), domestic.steps.map(step => step.id).concat('revision-feedback'))
    assert.equal(before[0].steps[0].resources.find(r => r.id === 'batch-review').channel, true)

    const showPath = '/api/projects/domestic/shows'
    await request(showPath + '/' + first.id, 'PATCH', { name: '山间故事', batch: '第七批' })
    const stepPath = '/api/projects/domestic/steps/' + domestic.steps[0].id
    await request(stepPath + '/status', 'PATCH', { status: 'complete' }, 404)
    await request(stepPath + '/status', 'PATCH', { showId: first.id, status: 'complete' })
    assert.equal(before[0].steps[0].showId, undefined)
    await request(stepPath + '/scope', 'PATCH', { showId: first.id }, 404)
    const duration = { amount: 1, unit: 'minutes' }
    await request(stepPath + '/duration', 'PATCH', { showId: first.id, duration })
    const resourcePath = stepPath + '/resources'
    const episode = await request(resourcePath, 'POST', {
      kind: 'link', name: '第1集', url: 'https://example.com/episode', showId: first.id, channel: true
    }, 201)
    await request(resourcePath, 'POST', {
      kind: 'link', name: '无效归属', url: 'https://example.com/invalid', showId: 'missing'
    }, 404)
    const second = await request(showPath, 'POST', { name: '第二部剧', batch: '' }, 201)
    const projects = JSON.parse(await readFile(join(directory, 'projects.json'), 'utf8'))
    const saved = projects[0]
    const revision = '/api/projects/domestic/steps/revision-feedback'
    await request(revision + '/notes', 'PATCH', { showId: first.id, text: '片尾字幕需要调整\n重新提交审核' })
    await request(revision + '/notes', 'PATCH', { showId: 'missing', text: '无效剧目' }, 404)
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR9sAAAAASUVORK5CYII='
    await request(revision + '/resources', 'POST', {
      showId: first.id, kind: 'file', filename: '伪装.png', name: '测试', data: 'aW52YWxpZA=='
    }, 400)
    const screenshot = await request(revision + '/resources', 'POST', {
      showId: first.id, kind: 'file', filename: '审核截图.png', name: '审核截图', data: png
    }, 201)
    assert.equal(screenshot.showId, first.id)
    assert.equal(screenshot.imageType, 'image/png')
    const download = await fetch(base + '/api/files/' + screenshot.id)
    assert.equal(download.headers.get('content-type'), 'image/png')
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), Buffer.from(png, 'base64'))
    const reviewState = (await request('/api/projects'))[0]
    assert.equal(reviewState.shows[0].revisionNote, '片尾字幕需要调整\n重新提交审核')
    assert.equal(reviewState.shows[1].revisionNote, undefined)
    assert.equal(reviewState.steps.at(-1).resources.length, 1)
    await request(revision + '/resources/' + screenshot.id, 'PATCH', { showId: null }, 404)
    await request('/api/projects/pugc/steps/revision-feedback/notes', 'PATCH', { text: '原创审核反馈' })
    assert.equal((await request('/api/projects'))[2].revisionNote, '原创审核反馈')
    assert.deepEqual(saved.shows, [{
      id: first.id, name: '山间故事', batch: '第七批',
      stepStatuses: { [domestic.steps[0].id]: 'complete' },
      stepDurations: { [domestic.steps[0].id]: duration }
    }, second])
    assert.equal(second.stepStatuses, undefined)
    assert.equal(second.stepDurations, undefined)
    await request(stepPath + '/status', 'PATCH', { showId: first.id, status: 'not-started' })
    assert.deepEqual((await request('/api/projects'))[0].shows[0].stepStatuses, {})
    assert.deepEqual(saved.steps.map(s => s.id), domestic.steps.map(s => s.id).concat('revision-feedback'))
    assert.equal(saved.steps[0].showId, undefined)
    assert.equal(episode.channel, true)
    assert.equal(episode.showId, first.id)
    const library = '/api/projects/domestic/steps/materials/resources'
    const sharedMaterial = await request(library, 'POST', { kind: 'link', name: '通用手册', url: 'https://example.com/manual' }, 201)
    const privateMaterial = await request(library, 'POST', {
      kind: 'link', name: '本剧手册', url: 'https://example.com/guidance', showId: first.id
    }, 201)
    const materialPath = '/api/projects/domestic/materials/order'
    await request(materialPath, 'PATCH', { showId: second.id, resourceIds: [privateMaterial.id, sharedMaterial.id] }, 400)
    assert.deepEqual(await request(materialPath, 'PATCH', {
      showId: first.id, resourceIds: [privateMaterial.id, sharedMaterial.id]
    }), [privateMaterial.id, sharedMaterial.id])
    assert.deepEqual(await request(materialPath, 'PATCH', {
      showId: second.id, resourceIds: [sharedMaterial.id]
    }), [privateMaterial.id, sharedMaterial.id])
    assert.equal(saved.steps[0].resources.find(r => r.id === 'batch-review').showId, undefined)
    assert.deepEqual(saved.steps[0].resources.filter(r => !r.showId || r.showId === second.id).map(r => r.id), domestic.steps[0].resources.map(r => r.id))
    assert.deepEqual(saved.steps[0].resources.find(r => r.showId === first.id), episode)
    const shared = await request(resourcePath + '/' + episode.id, 'PATCH', { showId: null })
    assert.equal(shared.showId, undefined)
    const scoped = await request(resourcePath + '/' + episode.id, 'PATCH', { showId: second.id })
    assert.equal(scoped.showId, second.id)
  } finally {
    await new Promise(resolve => server.close(resolve))
    await rm(directory, { recursive: true, force: true })
  }
})
