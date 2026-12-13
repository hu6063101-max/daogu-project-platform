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
let savingOrder = false
let lastShow
const stepStatusLabels = { 'not-started': '未完成', 'in-progress': '填写中', complete: '已完成' }
const durationUnits = { minutes: '分钟', hours: '小时', days: '天' }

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

function showOf(project) {
  const [projectId, , showId] = location.hash.slice(1).split('/')
  return project.shows?.find(item => item.id === showId && projectId === project.id) || project.shows?.[0]
}

function projectFragment(project, step, show) {
  const base = '#' + project.id
  const stepKey = step === null ? 'closed' : step?.id || ''
  if (show) return base + '/' + stepKey + '/' + show.id
  return stepKey ? base + '/' + stepKey : base
}

function select(project, step, show = showOf(project)) {
  const fragment = projectFragment(project, step, show)
  if (location.hash !== fragment) history.pushState(null, '', fragment)
  render()
}

const revisionStepId = 'revision-feedback'
const revisionDrafts = new Map()

function visibleResources(step, show) {
  return step.resources.filter(resource => !resource.showId || resource.showId === show?.id)
}

function render() {
  const [projectId, stepId] = location.hash.slice(1).split('/')
  const project = projects.find(item => item.id === projectId) || projects[0]
  if (!project) return
  const show = showOf(project)
  const steps = project.steps
  const step = steps.find(item => item.id === stepId) || null
  projectsNav.replaceChildren(...projects.map(item => {
    const active = item.id === project.id
    const tab = button('', 'project-tab' + (active ? ' selected' : ''), () => select(item))
    tab.append(el('span', 'project-glyph', item.id === 'pugc' ? 'P' : item.name[0]), el('span', 'project-label', item.name))
    tab.title = item.name
    tab.setAttribute('aria-label', item.name)
    if (active) tab.setAttribute('aria-current', 'true')
    return tab
  }))
  byId('breadcrumb').textContent = project.name
  byId('project-name').textContent = project.name
  const description = byId('project-description')
  description.textContent = project.description
  description.hidden = !project.description
  const rank = new Map((project.materialOrder || []).map((id, index) => [id, index]))
  const materials = [project.learning, ...steps].filter(item => item.id !== revisionStepId)
    .flatMap(item => visibleResources(item, show)
    .filter(resource => !resource.channel).map(resource => ({ step: item, resource })))
  materials.sort((a, b) => (rank.get(a.resource.id) ?? rank.size) - (rank.get(b.resource.id) ?? rank.size))
  byId('project-summary').replaceChildren(
    el('span', '', steps.length + ' 个流程'),
    el('span', '', materials.length + ' 项资料')
  )
  byId('add-step').onclick = () => editStep(project)

  renderProgress(project, show)
  renderSteps(project, step, show)
  renderMaterials(project, show, materials)
  renderShow(project, show)
  byId('load-notice').hidden = true
  byId('overview').hidden = false
  byId('work-grid').hidden = false
  byId('workspace').setAttribute('aria-busy', 'false')
}

function renderShow(project, show) {
  byId('show-header').hidden = !show
  byId('show-pager').hidden = !show
  const old = lastShow
  lastShow = show
  if (!show) return

  const index = project.shows.indexOf(show)
  byId('show-title').textContent = show.name || '未填写剧名'
  byId('show-batch').textContent = show.batch
  byId('show-batch').hidden = !show.batch
  const edit = byId('edit-show')
  edit.textContent = show.name ? '编辑剧目信息' : '填写剧名'
  edit.onclick = () => editShow(project, show)
  byId('show-position').textContent = '第 ' + (index + 1) + ' 页 / 共 ' + project.shows.length + ' 页'
  const previous = byId('previous-show')
  previous.disabled = index === 0
  previous.onclick = () => select(project, null, project.shows[index - 1])
  const next = byId('next-show')
  next.disabled = index === project.shows.length - 1
  next.onclick = () => select(project, null, project.shows[index + 1])
  byId('add-show').onclick = () => editShow(project)

  const oldIndex = project.shows.indexOf(old)
  if (oldIndex >= 0 && oldIndex !== index && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const offset = index > oldIndex ? '10px' : '-10px'
    byId('work-grid').animate(
      [{ opacity: .6, transform: 'translateX(' + offset + ')' }, { opacity: 1, transform: 'none' }],
      { duration: 180, easing: 'ease-out' }
    )
  }
}

function renderProgress(project, show) {
  const steps = project.steps
  const count = steps.length
  byId('workflow-progress').hidden = !count
  if (!count) return
  const statuses = (show || project).stepStatuses || {}
  const completed = steps.filter(step => statuses[step.id] === 'complete').length
  byId('progress-count').textContent = completed + ' / ' + count + ' 已完成'
  const track = byId('progress-track')
  track.setAttribute('aria-valuemax', count)
  track.setAttribute('aria-valuenow', completed)
  track.replaceChildren(...steps.map(step => {
    const status = statuses[step.id] || 'not-started'
    const cell = el('span', 'progress-cell')
    cell.dataset.status = status
    cell.title = step.name + ' · ' + stepStatusLabels[status]
    return cell
  }))
}

function stepStatusControl(project, show, step, row) {
  const owner = show || project
  const status = el('select')
  status.setAttribute('aria-label', step.name + '的填写状态')
  for (const [value, label] of Object.entries(stepStatusLabels)) {
    const option = el('option', '', label)
    option.value = value
    status.append(option)
  }
  status.value = owner.stepStatuses?.[step.id] || 'not-started'
  row.dataset.status = status.value
  status.onchange = async () => {
    const previous = row.dataset.status
    const hadFocus = document.activeElement === status
    status.disabled = true
    try {
      const path = '/api/projects/' + project.id + '/steps/' + step.id + '/status'
      const saved = await api(path, 'PATCH', { showId: show?.id, status: status.value })
      owner.stepStatuses ??= {}
      if (saved.status === 'not-started') delete owner.stepStatuses[step.id]
      else owner.stepStatuses[step.id] = saved.status
      if (status.isConnected) {
        row.dataset.status = saved.status
        renderProgress(project, show)
      } else {
        render()
      }
    } catch (error) {
      status.value = previous
      notify(error.message)
    } finally {
      status.disabled = false
      if (hadFocus && status.isConnected && document.activeElement === document.body) status.focus()
    }
  }
  const pill = el('div', 'step-status')
  pill.append(status)
  return pill
}

function renderSteps(project, step, show) {
  const steps = project.steps
  const sortable = steps.length > 1
  byId('step-order-help').hidden = !sortable
  const rows = steps.map((item, index) => {
    const active = item.id === step?.id
    const row = el('div', 'step-row' + (active ? ' selected' : ''))
    row.dataset.stepId = item.id
    const tab = button('', 'step-tab', () => {
      const hadFocus = document.activeElement === tab
      select(project, active ? null : item)
      if (hadFocus) stepsList.querySelector('[data-step-id="' + CSS.escape(item.id) + '"] .step-tab')?.focus({ preventScroll: true })
    })
    const text = el('span', 'step-text')
    const revision = item.id === revisionStepId
    const resources = visibleResources(item, show)
    const channels = resources.filter(resource => resource.channel)
    const summary = revision ? '审核意见与截图' : channels.length ? channels.length + ' 个入口' : '待添加通道'
    text.append(el('strong', '', item.name), el('small', '', summary))
    tab.append(el('span', 'step-number', String(index + 1).padStart(2, '0')), text)
    if (active) tab.setAttribute('aria-current', 'step')
    tab.setAttribute('aria-expanded', String(active))
    const metrics = el('div', 'step-metrics')
    const duration = (show || project).stepDurations?.[item.id]
    const label = duration ? duration.amount + ' ' + durationUnits[duration.unit] : '记录用时'
    const time = button(label, 'step-duration' + (duration ? ' recorded' : ''), () => editDuration(project, item, show))
    time.setAttribute('aria-label', '「' + item.name + '」' + (duration ? '用时 ' + label + '，点击修改' : '记录用时'))
    metrics.append(stepStatusControl(project, show, item, row), time)
    row.append(tab, metrics)
    if (sortable) row.append(reorderHandle(item.name))
    if (active) row.append(revision
      ? renderRevision(project, item, show, resources)
      : renderChannels(project, item, show, channels))
    return row
  })

  stepsList.replaceChildren(...rows)
  if (!rows.length) stepsList.append(el('p', 'muted workflow-empty', '新增一个流程，开始整理这个项目。'))
  bindRowOrder(stepsList, rows, (from, to, before, handle) =>
    moveStep(project, step, steps[from].id, steps[to].id, before, handle))
}

function reorderHandle(name) {
  const handle = el('button', 'step-handle')
  handle.type = 'button'
  handle.draggable = true
  handle.title = '拖动排序，或用上下方向键移动'
  handle.setAttribute('aria-label', '调整「' + name + '」的顺序，可用上下方向键')
  return handle
}

function bindRowOrder(list, rows, onMove) {
  let dragged
  let target
  let before
  function clearTarget() {
    if (target) delete target.dataset.dropEdge
    target = null
  }
  rows.forEach((row, index) => {
    const handle = row.querySelector('.step-handle')
    if (!handle) return
    handle.ondragstart = event => {
      if (savingOrder) {
        event.preventDefault()
        return
      }
      dragged = row
      row.classList.add('dragging')
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('application/x-daogu-sort', String(index))
    }
    handle.ondragend = () => {
      row.classList.remove('dragging')
      dragged = null
      clearTarget()
    }
    handle.onkeydown = event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
      event.preventDefault()
      const up = event.key === 'ArrowUp'
      const neighbor = index + (up ? -1 : 1)
      if (rows[neighbor]) onMove(index, neighbor, up, handle)
    }
  })
  list.ondragover = event => {
    if (!dragged) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const nearest = rows.find(row => event.clientY < row.getBoundingClientRect().bottom) || rows.at(-1)
    clearTarget()
    if (nearest === dragged) return
    const bounds = nearest.getBoundingClientRect()
    target = nearest
    before = event.clientY < bounds.top + bounds.height / 2
    target.dataset.dropEdge = before ? 'before' : 'after'
  }
  list.ondragleave = event => {
    if (!list.contains(event.relatedTarget)) clearTarget()
  }
  list.ondrop = event => {
    if (!dragged) return
    event.preventDefault()
    if (target) onMove(rows.indexOf(dragged), rows.indexOf(target), before)
    clearTarget()
  }
}

function reorderedIds(ids, movingId, targetId, before) {
  const order = ids.filter(id => id !== movingId)
  order.splice(order.indexOf(targetId) + (before ? 0 : 1), 0, movingId)
  return order
}

async function moveStep(project, selected, movingId, targetId, before, keyboardHandle) {
  if (savingOrder) return
  const stepIds = project.steps.map(item => item.id)
  const order = reorderedIds(stepIds, movingId, targetId, before)
  if (order.every((id, index) => id === stepIds[index])) return

  history.replaceState(null, '', projectFragment(project, selected, showOf(project)))
  savingOrder = true
  try {
    await api('/api/projects/' + project.id + '/steps', 'PATCH', { stepIds: order })
    const stepsById = new Map(project.steps.map(item => [item.id, item]))
    project.steps = order.map(id => stepsById.get(id)).concat(project.steps.filter(item => !stepIds.includes(item.id)))
    const restoreFocus = keyboardHandle && document.activeElement === keyboardHandle
    render()
    if (restoreFocus) stepsList.querySelector('[data-step-id="' + CSS.escape(movingId) + '"] .step-handle')?.focus()
    notify('流程顺序已保存')
  } catch (error) {
    notify(error.message)
  } finally {
    savingOrder = false
  }
}

function renderRevision(project, step, show, images) {
  const owner = show || project
  const key = project.id + '/' + (show?.id || '')
  const panel = el('section', 'step-channels revision-panel')
  const noteForm = el('form', 'revision-form')
  const notes = field('审核意见', 'revision-note', { type: 'textarea', max: 20000, required: false })
  const input = notes.querySelector('textarea')
  input.value = revisionDrafts.get(key) ?? owner.revisionNote ?? ''
  input.placeholder = '记录平台审核反馈和需要修改的内容'
  const saveNote = el('button', 'button primary', '保存意见')
  saveNote.type = 'submit'
  saveNote.disabled = input.value === (owner.revisionNote || '')
  input.oninput = () => {
    revisionDrafts.set(key, input.value)
    saveNote.disabled = input.value === (owner.revisionNote || '')
  }
  noteForm.onsubmit = async event => {
    event.preventDefault()
    if (saveNote.disabled) return
    const text = input.value
    saveNote.disabled = true
    input.readOnly = true
    try {
      const path = '/api/projects/' + project.id + '/steps/' + step.id + '/notes'
      const saved = await api(path, 'PATCH', { text, showId: show?.id })
      owner.revisionNote = saved.text
      if (revisionDrafts.get(key) === text) revisionDrafts.delete(key)
      notify('审核意见已保存')
    } catch (error) {
      notify(error.message)
    } finally {
      input.readOnly = false
      saveNote.disabled = input.value === (owner.revisionNote || '')
    }
  }
  noteForm.append(notes, saveNote)

  const header = el('div', 'channel-heading')
  header.append(el('h3', '', '审核截图'),
    button('＋ 添加截图', 'button', () => editResource(project, step, 'file', show)))
  panel.append(noteForm, header)

  if (images.length) {
    const grid = el('ul', 'revision-images')
    for (const image of images) {
      const row = el('li', 'revision-image')
      const src = '/api/files/' + image.id
      const preview = el('img')
      preview.src = src
      preview.alt = image.name
      preview.loading = 'lazy'
      const actions = el('div', 'revision-image-actions')
      const download = el('a', 'button quiet', '下载')
      download.href = src
      download.download = image.filename
      download.setAttribute('aria-label', '下载 ' + image.name)
      const remove = button('移除', 'button quiet', () => removeResource(project, step, image))
      remove.setAttribute('aria-label', '移除 ' + image.name)
      actions.append(download, remove)
      row.append(preview, el('span', 'muted revision-image-name', image.name), actions)
      grid.append(row)
    }
    panel.append(grid)
  }
  return panel
}

function renderChannels(project, step, show, channels) {
  const panel = el('section', 'step-channels')
  const header = el('div', 'channel-heading')
  header.append(el('h3', '', '提交通道'))
  header.append(button('＋ 添加通道', 'button primary', () => editResource(project, step, 'link', show, true)))
  panel.append(header)
  if (step.description) panel.append(el('p', 'muted channel-description', step.description))
  if (channels.length) panel.append(renderResourceList(project, show, channels.map(resource => ({ step, resource }))))
  else panel.append(el('p', 'muted channel-empty', '添加本环节使用的提交表或办理入口。'))
  return panel
}

function renderMaterials(project, show, materials) {
  detail.replaceChildren()
  const header = el('div', 'detail-heading')
  header.append(el('h2', '', '项目资料'), el('p', '', '制作标准、方法、手册和学习文档。'))
  const actions = el('div', 'resource-actions material-actions')
  actions.append(
    button('上传文档', 'button', () => editResource(project, project.learning, 'file', show)),
    button('＋ 添加资料链接', 'button', () => editResource(project, project.learning, 'link', show))
  )
  detail.append(header, actions)
  const sortable = materials.length > 1
  if (!materials.length) {
    detail.append(el('p', 'muted channel-empty', '上传 Markdown、Word、PDF，或添加参考文档链接。'))
    return
  }
  if (sortable) detail.append(el('p', 'muted material-order-help', '拖动六点手柄调整资料顺序'))
  const list = renderResourceList(project, show, materials, sortable)
  detail.append(list)
  if (sortable) {
    const ids = materials.map(entry => entry.resource.id)
    bindRowOrder(list, [...list.children], (from, to, before, handle) =>
      moveMaterial(project, show, ids, ids[from], ids[to], before, handle))
  }
}

async function moveMaterial(project, show, ids, movingId, targetId, before, keyboardHandle) {
  if (savingOrder) return
  const order = reorderedIds(ids, movingId, targetId, before)
  if (order.every((id, index) => id === ids[index])) return
  savingOrder = true
  try {
    project.materialOrder = await api('/api/projects/' + project.id + '/materials/order',
      'PATCH', { resourceIds: order, showId: show?.id })
    const restoreFocus = keyboardHandle && document.activeElement === keyboardHandle
    render()
    if (restoreFocus) detail.querySelector('[data-resource-id="' + CSS.escape(movingId) + '"] .step-handle')?.focus()
    notify('资料顺序已保存')
  } catch (error) {
    notify(error.message)
  } finally {
    savingOrder = false
  }
}

function renderResourceList(project, show, entries, sortable = false) {
  const list = el('ul', 'resource-list')
  list.append(...entries.map(({ step, resource }) => {
    const row = el('li', 'resource' + (show ? ' scoped-resource' : ''))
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
    const kind = resource.channel ? '入口' : isLink ? '链接' : '文档'
    const openLabel = resource.channel && ['opc', 'global-scripts'].includes(resource.id) ? '打开剧本库' : isLink ? '打开' : '下载'
    actual.append(el('span', 'resource-kind', kind), name, el('span', 'resource-open', openLabel))
    const remove = button('移除', 'button quiet', () => removeResource(project, step, resource))
    remove.setAttribute('aria-label', '移除 ' + resource.name)
    const controls = el('div', 'resource-controls')
    if (show) {
      const scope = button(resource.showId ? '仅本剧' : '项目通用',
        'scope-chip' + (resource.showId ? ' show-only' : ''),
        () => editResourceScope(project, step, show, resource))
      scope.setAttribute('aria-label', scope.textContent + '，设置「' + resource.name + '」的使用范围')
      scope.title = '更改使用范围'
      controls.append(scope)
    }
    controls.append(remove)
    if (sortable) {
      row.dataset.resourceId = resource.id
      controls.append(reorderHandle(resource.name))
    }
    row.append(actual, controls)
    return row
  }))
  return list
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

function editDuration(project, step, show) {
  const owner = show || project
  const existing = owner.stepDurations?.[step.id]
  const amountField = field('数值', 'amount', { type: 'number', required: false })
  const amount = amountField.querySelector('input')
  amount.min = '0'
  amount.step = 'any'
  amount.value = existing?.amount ?? ''
  const unitField = el('label', 'field')
  const unit = el('select')
  unit.name = 'unit'
  for (const [value, label] of Object.entries(durationUnits)) {
    const option = el('option', '', label)
    option.value = value
    unit.append(option)
  }
  unit.value = existing?.unit || 'minutes'
  unitField.append(el('span', '', '单位'), unit)
  const fields = el('div', 'duration-fields')
  fields.append(amountField, unitField)
  openEditor('记录用时', [el('p', '', step.name), fields], async data => {
    const raw = data.get('amount')
    const duration = raw === '' ? null : { amount: Number(raw), unit: data.get('unit') }
    const saved = await api('/api/projects/' + project.id + '/steps/' + step.id + '/duration',
      'PATCH', { showId: show?.id, duration })
    owner.stepDurations ??= {}
    if (saved.duration) owner.stepDurations[step.id] = saved.duration
    else delete owner.stepDurations[step.id]
    render()
    notify(saved.duration ? '用时已保存' : '用时已清除')
  })
}

function editStep(project) {
  const fields = [
    field('流程名称', 'name', { max: 60 }),
    field('流程说明（可选）', 'description', { type: 'textarea', max: 500, required: false })
  ]
  openEditor('新增流程', fields, async data => {
    const step = await api('/api/projects/' + project.id + '/steps', 'POST', Object.fromEntries(data))
    project.steps.push(step)
    select(project, step)
    notify('流程已添加')
  })
}

function editShow(project, show) {
  const name = field('剧名', 'name', { max: 120 })
  const batch = field('批次（可选）', 'batch', { max: 60, required: false })
  if (show) {
    name.querySelector('input').value = show.name
    batch.querySelector('input').value = show.batch
  }
  const fields = [name, batch]
  if (!show) fields.push(el('p', 'muted', '新页沿用固定项目流程、通用通道和资料。每部剧单独记录进度和用时。'))
  openEditor(show ? '编辑剧目信息' : '新增剧目页', fields, async data => {
    const path = '/api/projects/' + project.id + '/shows'
    const saved = await api(show ? path + '/' + show.id : path, show ? 'PATCH' : 'POST', Object.fromEntries(data))
    if (show) {
      Object.assign(show, saved)
      render()
    } else {
      project.shows.push(saved)
      select(project, undefined, saved)
    }
    notify(show ? '剧目信息已保存' : '剧目页已添加')
  }, show ? '保存' : '创建新页')
}

function scopeField(local) {
  const group = el('fieldset', 'scope-field')
  group.append(el('legend', '', '使用范围'))
  const options = el('div', 'scope-options')
  for (const [value, label] of [['show', '仅本剧'], ['shared', '项目通用']]) {
    const option = el('label', 'scope-option')
    const radio = el('input')
    radio.type = 'radio'
    radio.name = 'scope'
    radio.value = value
    radio.checked = local === (value === 'show')
    option.append(radio, el('span', '', label))
    options.append(option)
  }
  group.append(options, el('p', 'muted', '仅本剧的内容显示在当前剧目页。项目通用内容适用于本项目的每部剧。'))
  return group
}

function editResourceScope(project, step, show, resource) {
  openEditor('修改使用范围', [el('p', '', resource.name), scopeField(Boolean(resource.showId))], async data => {
    const showId = data.get('scope') === 'show' ? show.id : null
    const saved = await api(resourcePath(project, step) + '/' + resource.id, 'PATCH', { showId })
    step.resources[step.resources.indexOf(resource)] = saved
    render()
    notify('使用范围已更新')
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

function editResource(project, step, kind, show, channel = false) {
  const isLink = kind === 'link'
  const screenshot = step.id === revisionStepId
  const nameField = field(channel ? '通道名称' : isLink ? '链接名称' : '文档名称（可选）', 'name', { max: 160, required: isLink })
  const sourceField = isLink ? field('链接地址', 'url', { type: 'url', max: 4000 }) : field('选择文档', 'file', { type: 'file' })
  const fields = screenshot ? [field('选择截图', 'file', { type: 'file' })] : [nameField, sourceField]
  if (screenshot) fields[0].querySelector('input').accept = 'image/png,image/jpeg,image/webp'
  if (show && !screenshot) fields.push(scopeField(channel))
  if (!isLink) fields.push(el('p', 'muted', screenshot ? '支持 PNG、JPG、WebP，单张最多 50 MB。' : '单个文档最多 50 MB。'))
  const title = screenshot ? '添加截图' : channel ? '添加通道' : isLink ? '添加资料链接' : '上传文档'
  openEditor(title, fields, async data => {
    const body = { kind, name: String(data.get('name') ?? '').trim(), channel }
    if (show && (screenshot || data.get('scope') === 'show')) body.showId = show.id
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
    notify(screenshot ? '截图已添加' : channel ? '通道已添加' : isLink ? '资料链接已添加' : '文档已上传')
  }, title)
}

function removeResource(project, step, resource) {
  const fields = [el('p', '', '从「' + step.name + '」移除「' + resource.name + '」？')]
  const label = resource.imageType ? '截图' : resource.channel ? '通道' : '资料'
  if (project.shows && !resource.showId) fields.push(el('p', 'muted', '此' + label + '会从本项目所有剧目页移除。'))
  openEditor('移除' + label, fields, async () => {
    await api(resourcePath(project, step) + '/' + resource.id, 'DELETE', {})
    step.resources = step.resources.filter(item => item.id !== resource.id)
    render()
    notify(label + '已移除')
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

const sidebarToggle = byId('toggle-sidebar')
function setSidebarCollapsed(collapsed) {
  document.body.classList.toggle('sidebar-collapsed', collapsed)
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed))
  const label = collapsed ? '展开项目栏' : '收起项目栏'
  sidebarToggle.setAttribute('aria-label', label)
  sidebarToggle.title = label
}
try {
  setSidebarCollapsed(localStorage.getItem('daogu.sidebarCollapsed') === 'true')
} catch {}
sidebarToggle.onclick = () => {
  const collapsed = !document.body.classList.contains('sidebar-collapsed')
  setSidebarCollapsed(collapsed)
  try { localStorage.setItem('daogu.sidebarCollapsed', String(collapsed)) } catch {}
}

const materialsToggle = byId('toggle-materials')
function setMaterialsCollapsed(collapsed) {
  byId('work-grid').classList.toggle('materials-collapsed', collapsed)
  detail.hidden = collapsed
  materialsToggle.setAttribute('aria-expanded', String(!collapsed))
  const label = collapsed ? '展开项目资料' : '收起项目资料'
  materialsToggle.setAttribute('aria-label', label)
  materialsToggle.title = label
}
try {
  setMaterialsCollapsed(localStorage.getItem('daogu.materialsCollapsed') === 'true')
} catch {}
materialsToggle.onclick = () => {
  const collapsed = !detail.hidden
  setMaterialsCollapsed(collapsed)
  try { localStorage.setItem('daogu.materialsCollapsed', String(collapsed)) } catch {}
}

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
