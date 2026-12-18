# Legado

IDE 和浏览器里的小说阅读插件，对接 [阅读 Web](https://github.com/kukume/legado-web) 的开放接口：书架、目录、正文、进度同步。IntelliJ 插件兼容 2025.2 及以上。

> **需要先搭建阅读 Web 服务端。** [legado-web](https://github.com/kukume/legado-web)（Docker 一键部署，见其 README）。

使用前在阅读 Web 中打开“我的 → API Key”创建一个 Key（`lgd_` 开头），然后在插件设置里填写服务器地址和这个 Key。只显示书架中的文字书（听书、视频、漫画不支持）。

本仓库同时包含三个客户端：

| 目录 | 平台 |
|---|---|
| [`IntelliJ/`](IntelliJ/) | IntelliJ IDEA 插件（[说明](#intellij-插件)） |
| [`vscode/`](vscode/) | Visual Studio Code 扩展（[说明](#vs-code-扩展)） |
| [`chrome/`](chrome/) | Chrome 扩展（[说明](#chrome-扩展)） |

## VS Code 扩展

1. 在扩展市场搜索 **Legado**。也可以从 [Releases](https://github.com/kukume/legado-plugins/releases/latest) 下载 `legado-*.vsix`（或在 `vscode/` 下执行 `npm install && npm run package`），再用 **Install from VSIX…** 安装。
2. 打开设置搜索 `Legado`，填入阅读 Web 的 **服务器地址**（如 `http://192.168.1.10:8080`）与 **API Key**。
3. 活动栏打开 Legado 侧栏，刷新书架后即可阅读。


## IntelliJ 插件

原项目 https://github.com/nancheung/legado-reader

兼容 IntelliJ Platform 2025.2（build 252）及以上。

1. 在 IDE 的 Settings → Plugins → Marketplace 搜索 **Legado**。也可以从 [Releases](https://github.com/kukume/legado-plugins/releases/latest) 下载 zip，用 Settings → Plugins → ⚙ → **Install Plugin from Disk…** 安装。
2. 在 Settings → Tools → **Legado** 中填写阅读 Web 的 **服务器地址** 与 **API Key**。
3. 打开右侧的 Legado 工具窗口，刷新书架后即可阅读。同时打开多个项目时，每个项目有自己的阅读窗口。

本地构建：在 `IntelliJ/` 目录执行

```bash
./gradlew buildPlugin
```

生成的 zip 位于 `IntelliJ/build/distributions/`。

## Chrome 扩展

在任意网页里显示正文，需要 Chrome 123 及以上。目前需要自己构建：在 `chrome/` 目录执行

```bash
npm install && npm run build
```

然后打开 `chrome://extensions`，开启“开发者模式”，点“加载已解压的扩展程序”，选择 `chrome/dist`。扩展收集和发送哪些数据，见 [隐私政策](chrome/PRIVACY.md)。

1. 点工具栏上的插件图标打开侧边栏，填写 **服务器地址** 与 **API Key**，保存时允许访问这个服务器。
2. 在书架里打开一本书，可以直接在侧边栏里读。
3. 切到要显示文字的网页，按 `Alt+X`（Mac 为 `⌥X`）显示阅读浮层。

浮层有两种模式，在侧边栏或用 `Alt+S` 切换：

| 模式 | 显示位置 | 说明 |
|---|---|---|
| 输入框 | 空的输入框、文本框、富文本编辑器 | 像占位提示一样显示，开始输入就隐藏，再点一下输入框恢复。密码框和很窄的输入框（如验证码、数量）不显示 |
| 网页元素 | 自己点选的一块网页内容 | 沿用那里的字体和背景，每个网站记住上次的位置 |

选取位置时，`↑` / `↓` 扩大或缩小范围，`Enter` 确定，`Esc` 或鼠标右键取消。从侧边栏点“选取位置”时焦点还在侧边栏，这些按键在侧边栏里按也有效。

文字不分段，按所在位置的大小连续铺满，末尾显示“当前段/本章总段数”（可在设置里关闭）。

当前网页开着浮层时，侧边栏不再显示正文，改为一张小卡片：显示当前段/本章总段数，可以上一段、下一段；勾选“同时在侧边栏显示正文”后照常显示。

文字只是盖在网页上面，不会写进输入框，也就不会被提交或存成草稿。网页自己的弹窗、固定的顶栏挡在前面时，文字会让开。

在显示的文字上点鼠标左键下一页、右键上一页（不弹出浏览器的右键菜单；需要菜单时按住 `Shift` 再点右键）。没有显示文字的地方，鼠标照常使用。

鼠标不在浮层上时也可以翻页：按住 `Alt`（Mac 为 `Option`）滚动滚轮，往下是下一段、往上是上一段，滚一次只翻一段；或者用鼠标侧键，前进键下一段、后退键上一段（浮层显示时不会让网页前进、后退）。两种都可以在设置里关闭。

| 快捷键 | 作用 |
|---|---|
| `Alt+X` | 显示 / 隐藏 |
| `Alt+.` / `Alt+,` | 下一页 / 上一页（到头时自动换章） |
| `Alt+S` | 切换模式 |

快捷键可以在 `chrome://extensions/shortcuts` 修改。默认只能在按过快捷键或点过图标的网页上显示；勾选侧边栏里的“在此网站自动显示”后，这个网站每次打开都会显示。

限制：浏览器自带页面（`chrome://`）和应用商店不允许插件运行，网页中嵌入的框架（iframe）里的输入框不支持。
