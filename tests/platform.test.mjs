import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createPlatform } from '../server.mjs'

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
    assert.deepEqual(defaults.map(p => p.steps.length), [5, 6, 1])
    assert.equal(defaults[0].steps[1].resources.length, 0)
    assert.equal(defaults[1].steps[4].resources.length, 0)
    assert.equal(defaults[1].steps[3].resources[0].url, defaults[0].steps[2].resources[0].url)
    assert.equal(defaults[1].steps[5].resources[0].url, defaults[0].steps[4].resources[0].url)

    const project = await change('/api/projects', 'POST', { name: '制作测试' }, 201)
    const steps = '/api/projects/' + project.id + '/steps'
    const step = await change(steps, 'POST', { name: '分镜确认', description: '看本周的表格' }, 201)
    const resources = steps + '/' + step.id + '/resources'
    const link = await change(resources, 'POST', { kind: 'link', name: '周表', url: 'https://example.com/form' }, 201)
    await change(resources, 'POST', { kind: 'link', name: '无效', url: 'javascript:alert(1)' }, 400)
    const data = Buffer.from('可下载的文档')
    const file = await change(resources, 'POST', {
      kind: 'file', name: '本周资料', filename: '资料.txt', data: data.toString('base64')
    }, 201)

    await close()
    base = await start()
    const persisted = (await read()).find(p => p.id === project.id)
    assert.deepEqual(persisted.steps[0].resources, [link, file])
    const download = await fetch(base + '/api/files/' + file.id)
    assert.equal(download.status, 200)
    assert.match(download.headers.get('content-disposition'), /attachment/)
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), data)
    await change(resources + '/' + link.id, 'DELETE', {})
    await change(resources + '/' + file.id, 'DELETE', {})
    assert.equal((await fetch(base + '/api/files/' + file.id)).status, 404)
    assert.deepEqual((await read()).find(p => p.id === project.id).steps[0].resources, [])
  } finally {
    if (server) await close()
    await rm(directory, { recursive: true, force: true })
  }
})
