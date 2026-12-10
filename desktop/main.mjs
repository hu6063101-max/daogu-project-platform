import { mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, dialog, Menu, shell } from 'electron'
import { createPlatform } from '../server.mjs'

const port = 4317
const workspaceUrl = 'http://127.0.0.1:' + port
const appId = 'com.daogu.workspace'
const legacyData = 'H:\\稻谷项目操作平台\\data'
const bundledIcon = new URL('./daogu-rice.ico', import.meta.url)

let window
let server

function openExternal(url) {
  const { protocol, origin } = new URL(url)
  if (origin === workspaceUrl || !['http:', 'https:'].includes(protocol)) return
  shell.openExternal(url).catch(() => {
    dialog.showErrorBox('无法打开链接', '请检查默认浏览器设置，再试一次。')
  })
}

async function start() {
  const fallback = join(app.getPath('appData'), 'DaoguWorkspace', 'data')
  const dataDirectory = existsSync(join(legacyData, 'projects.json')) ? legacyData : fallback
  const profile = join(dataDirectory, 'desktop-profile')
  mkdirSync(profile, { recursive: true })
  app.setPath('userData', profile)
  app.setPath('sessionData', profile)

  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }

  app.setAppUserModelId(appId)
  app.on('second-instance', () => {
    if (!window) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => server?.close())
  await app.whenReady()

  server = createPlatform(dataDirectory)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', resolve)
  })

  Menu.setApplicationMenu(null)
  window = new BrowserWindow({
    show: false,
    width: 1340,
    height: 900,
    minWidth: 660,
    minHeight: 540,
    title: '稻谷项目操作平台',
    icon: fileURLToPath(bundledIcon),
    backgroundColor: '#f4f5ef',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  })
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin === workspaceUrl) return
    event.preventDefault()
    openExternal(url)
  })
  window.once('closed', () => { window = null })
  window.once('ready-to-show', () => window?.show())
  await window.loadURL(workspaceUrl)
}

start().catch(error => {
  const message = error.code === 'EADDRINUSE'
    ? '浏览器版工作台正在运行。请先关闭启动浏览器版的命令窗口，再打开桌面应用。'
    : '应用无法启动。请确认数据所在磁盘可以访问，再试一次。'
  console.error(error)
  dialog.showErrorBox('稻谷项目操作平台', message)
  app.quit()
})
