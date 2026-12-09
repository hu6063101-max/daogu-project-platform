const byId = id => document.getElementById(id)
const projectsNav = byId('projects')
const stepsList = byId('steps')
const detail = byId('detail')
const dialog = byId('editor')
const form = byId('editor-form')
const submit = byId('save-editor')
let projects = []
let applyEditor
let toastTimer

function el(tag, className, label) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (label !== undefined) node.textContent = label
  return node
}

function button(label, className, handler) {
  const node = el('button', className, label)
  node.type = 'button'
  node.addEventListener('click', handler)
  return node
}

async function api(path, method = 'GET', data) {
  const response = await fetch(path, method === 'GET' ? {} : {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || '操作失败，请重试。')
  return body
}

function select(project, step) {
  const fragment = '#' + project.id + (step ? '/' + step.id : '')
  if (location.hash !== fragment) history.pushState(null, '', fragment)
  render()
}

function render() {
  const [projectId, stepId] = location.hash.slice(1).split('/')
  const project = projects.find(item => item.id === projectId) || projects[0]
  if (!project) return
  const step = project.steps.find(item => item.id === stepId) || project.steps[0]
  projectsNav.replaceChildren(...projects.map(item => {
    const active = item.id === project.id
    const tab = button('', 'project-tab' + (active ? ' selected' : ''), () => select(item))
    tab.append(el('span', 'project-glyph', item.id === 'pugc' ? 'P' : item.name[0]), el('span', 'project-label', item.name))
    if (active) tab.setAttribute('aria-current', 'true')
    return tab
  }))
  byId('breadcrumb').textContent = project.name
  byId('project-name').textContent = project.name
  const description = byId('project-description')
  description.textContent = project.description
  description.hidden = !project.description
  const resourceTotal = project.steps.reduce((count, item) => count + item.resources.length, 0)
  byId('project-summary').replaceChildren(
    el('span', '', project.steps.length + ' 个流程'),
    el('span', '', resourceTotal + ' 项资料')
  )
  byId('add-step').onclick = () => editStep(project)

  stepsList.replaceChildren(...project.steps.map((item, index) => {
    const active = item.id === step?.id
    const tab = button('', 'step-tab' + (active ? ' selected' : ''), () => select(project, item))
    const text = el('span', 'step-text')
    text.append(el('strong', '', item.name), el('small', '', item.resources.length ? item.resources.length + ' 项资料' : '待添加资料'))
    tab.append(el('span', 'step-number', String(index + 1).padStart(2, '0')), text)
    if (active) tab.setAttribute('aria-current', 'step')
    return tab
  }))
  if (!project.steps.length) stepsList.append(el('p', 'muted workflow-empty', '新增一个流程，开始整理这个项目。'))

  renderDetail(project, step)
  byId('load-notice').hidden = true
  byId('overview').hidden = false
  byId('work-grid').hidden = false
  byId('workspace').setAttribute('aria-busy', 'false')
}

function renderDetail(project, step) {
  detail.replaceChildren()
  if (!step) {
    const blank = el('div', 'empty')
    blank.append(el('h2', '', '还没有流程'), el('p', '', '添加流程后，就可以把相关表格和文档放在这里。'))
    detail.append(blank)
    return
  }
  const header = el('div', 'detail-heading')
  header.append(el('h2', '', step.name))
  if (step.description) header.append(el('p', '', step.description))

  const tools = el('div', 'resources-heading')
  const title = el('h3', '', '链接与文档')
  const actions = el('div', 'resource-actions')
  actions.append(
    button('上传文档', 'button', () => editResource(project, step, 'file')),
    button('＋ 添加链接', 'button primary', () => editResource(project, step, 'link'))
  )
  tools.append(title, actions)
  detail.append(header, tools)

  if (!step.resources.length) {
    const empty = el('div', 'empty resource-empty')
    empty.append(el('span', 'empty-symbol', '+'), el('strong', '', '还没有资料'),
      el('p', '', '拿到相应表格后，把链接或文档添加到这个流程。'))
    detail.append(empty)
    return
  }

  const list = el('ul', 'resource-list')
  list.append(...step.resources.map(resource => {
    const row = el('li', 'resource')
    const isLink = resource.kind === 'link'
    const actual = el('a', 'resource-link')
    actual.href = isLink ? resource.url : '/api/files/' + resource.id
    if (isLink) {
      actual.target = '_blank'
      actual.rel = 'noopener noreferrer'
    }
    const name = el('div', 'resource-text')
    const hostname = isLink ? new URL(resource.url).hostname : ''
    const providers = { 'docs.qq.com': '腾讯文档', 'www.kdocs.cn': 'WPS 云文档', 'daoguyujia.feishu.cn': '飞书' }
    name.append(el('strong', '', resource.name), el('small', '', isLink ? (providers[hostname] || hostname) : resource.filename))
    actual.append(el('span', 'resource-kind', isLink ? '链接' : '文档'), name, el('span', 'resource-open', isLink ? '打开' : '下载'))
    const remove = button('移除', 'button quiet', () => removeResource(project, step, resource))
    remove.setAttribute('aria-label', '移除 ' + resource.name)
    row.append(actual, remove)
    return row
  }))
  detail.append(list)
}

function notify(message) {
  const toast = byId('toast')
  clearTimeout(toastTimer)
  toast.textContent = message
  toast.hidden = false
  toastTimer = setTimeout(() => { toast.hidden = true }, 3500)
}

function field(label, name, { type = 'text', max, required = true } = {}) {
  const wrapper = el('label', 'field')
  const input = el(type === 'textarea' ? 'textarea' : 'input', '')
  input.name = name
  if (type !== 'textarea') input.type = type
  if (max) input.maxLength = max
  input.required = required
  wrapper.append(el('span', '', label), input)
  return wrapper
}

function openEditor(title, fields, action, label = '保存', destructive = false) {
  byId('editor-title').textContent = title
  byId('editor-fields').replaceChildren(...fields)
  byId('editor-error').hidden = true
  submit.textContent = label
  submit.className = 'button ' + (destructive ? 'danger' : 'primary')
  applyEditor = action
  dialog.showModal()
  byId('editor-fields').querySelector('input, textarea')?.focus()
  if (destructive) byId('cancel-editor').focus()
}

function editStep(project) {
  openEditor('新增流程', [
    field('流程名称', 'name', { max: 60 }),
    field('流程说明（可选）', 'description', { type: 'textarea', max: 500, required: false })
  ], async data => {
    const step = await api('/api/projects/' + project.id + '/steps', 'POST', Object.fromEntries(data))
    project.steps.push(step)
    select(project, step)
    notify('流程已添加')
  })
}

function resourcePath(project, step) {
  return '/api/projects/' + project.id + '/steps/' + step.id + '/resources'
}

function fileData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result.split(',', 2)[1])
    reader.onerror = () => reject(new Error('无法读取这个文档，请重新选择。'))
    reader.readAsDataURL(file)
  })
}

function editResource(project, step, kind) {
  const isLink = kind === 'link'
  const nameField = field(isLink ? '链接名称' : '文档名称（可选）', 'name', { max: 160, required: isLink })
  const sourceField = isLink ? field('链接地址', 'url', { type: 'url', max: 4000 }) : field('选择文档', 'file', { type: 'file' })
  const fields = [nameField, sourceField]
  if (!isLink) fields.push(el('p', 'muted', '单个文档最多 50 MB。'))
  openEditor(isLink ? '添加链接' : '上传文档', fields, async data => {
    const body = { kind, name: String(data.get('name')).trim() }
    if (isLink) {
      body.url = data.get('url')
    } else {
      const file = data.get('file')
      if (!file?.name) throw new Error('请先选择一个文档。')
      if (file.size > 50 * 1024 * 1024) throw new Error('单个文档最多 50 MB。')
      body.name ||= file.name.slice(0, 160)
      body.filename = file.name
      body.data = await fileData(file)
    }
    const resource = await api(resourcePath(project, step), 'POST', body)
    step.resources.push(resource)
    render()
    notify(isLink ? '链接已添加' : '文档已上传')
  }, isLink ? '添加链接' : '上传文档')
}

function removeResource(project, step, resource) {
  openEditor('移除资料', [el('p', '', '从「' + step.name + '」移除「' + resource.name + '」？')], async () => {
    await api(resourcePath(project, step) + '/' + resource.id, 'DELETE', {})
    step.resources = step.resources.filter(item => item.id !== resource.id)
    render()
    notify('资料已移除')
  }, '确认移除', true)
}

byId('add-project').onclick = () => {
  openEditor('新增项目', [
    field('项目名称', 'name', { max: 60 }),
    field('项目说明（可选）', 'description', { type: 'textarea', max: 300, required: false })
  ], async data => {
    const project = await api('/api/projects', 'POST', Object.fromEntries(data))
    projects.push(project)
    select(project)
    notify('项目已添加')
  })
}
const dismiss = [byId('cancel-editor'), byId('close-editor')]
dismiss.forEach(node => { node.onclick = () => dialog.close() })
dialog.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault() })
form.addEventListener('submit', async event => {
  event.preventDefault()
  if (submit.disabled) return
  const data = new FormData(form)
  byId('editor-error').hidden = true
  submit.disabled = true
  dismiss.forEach(node => { node.disabled = true })
  try {
    await applyEditor(data)
    dialog.close()
  } catch (error) {
    byId('editor-error').textContent = error.message
    byId('editor-error').hidden = false
  } finally {
    submit.disabled = false
    dismiss.forEach(node => { node.disabled = false })
  }
})

window.addEventListener('popstate', render)
byId('add-project').disabled = true
api('/api/projects').then(data => {
  projects = data
  byId('add-project').disabled = false
  render()
}).catch(() => {
  byId('workspace').setAttribute('aria-busy', 'false')
  byId('load-notice').textContent = '无法读取项目，请确认平台已启动，然后刷新页面。'
})
