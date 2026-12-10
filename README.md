# 稻谷项目操作平台

## Windows 桌面版

在仓库的 [Releases](https://github.com/hu6063101-max/daogu-project-platform/releases) 页面下载最新的 `DaoguWorkspace-Setup-*-x64.exe`。安装向导可以选择安装位置，例如 H 盘。完成后，从桌面或开始菜单打开「稻谷项目操作平台」。工作台有独立窗口，腾讯文档、WPS 和飞书等外部链接会在默认浏览器打开。

如果 H 盘已有 `H:\稻谷项目操作平台\data\projects.json`，桌面版会继续使用该目录里的资料和进度。首次使用且没有这份数据时，应用会在 `%APPDATA%\DaoguWorkspace\data` 创建工作区。GitHub 仓库保存源代码和安装包，运行数据由本机保存。

## 开发和打包

```powershell
npm ci
npm test
npm start
npm run build:win
```

安装包输出在 `dist`。原浏览器版可用 `node server.mjs` 启动。两种运行方式使用同一个本地端口，请一次运行其中一种。
