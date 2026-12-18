# Legado Chrome 扩展隐私政策

生效日期：2026 年 12 月 18 日

本扩展是阅读 Web（[legado-web](https://github.com/kukume/legado-web)）的客户端。服务器由用户自己搭建，本扩展的开发者不运营任何服务器，也收不到用户的任何数据。

## 保存在浏览器里的数据

以下数据只保存在用户自己的浏览器中（`chrome.storage` 和扩展页面的 `localStorage`），不会同步到其他地方：

- 用户填写的服务器地址和 API Key
- 扩展生成的随机设备标识，用来区分多台设备的阅读进度
- 阅读设置，例如浮层模式、字号、文字颜色、翻页方式
- 正在读的书的基本信息，以及还没保存到服务器的阅读进度
- 在哪些网站选中过显示位置：网站域名，以及所选网页元素的 CSS 选择器
- 用户开启了“自动显示”的网站
- 当前读到的章节正文。这部分只在浏览器运行期间暂存，关闭浏览器后即被清除

## 发送到哪里

扩展只连接用户自己在设置里填写的阅读 Web 服务器，用于：

- 读取书架、目录和章节正文
- 保存和同步阅读进度

请求里会带上 API Key 和设备标识，用于身份验证和区分设备。这些数据由用户自己的服务器处理，适用该服务器的管理规定。

## 不做的事

- 不收集、不保存、不上传用户浏览的网页内容和浏览记录。为了把浮层放好，扩展只在网页里临时查看元素的位置、大小、颜色，以及输入框是否为空，这些信息不会离开当前网页
- 不使用任何统计、分析、广告或错误上报服务
- 不把任何数据发送给开发者或任何第三方，也不出售数据
- 不下载或执行远程代码，所有代码都在扩展安装包中

## 网站权限

扩展默认不能访问任何网站。保存设置时，扩展会请求访问用户填写的服务器地址，用户在 Chrome 的提示中同意后才能连接。只有在用户点击扩展图标或按快捷键时，才会临时访问当前标签页并显示阅读浮层。只有用户为某个网站开启“自动显示”并在 Chrome 弹出的提示中同意后，扩展才会在打开该网站时自动显示浮层。用户可以随时在扩展设置或 Chrome 的扩展管理页面收回这些权限。

## 删除数据

- 在扩展设置中清空服务器地址和 API Key，扩展就不再连接服务器
- 卸载扩展会删除浏览器里保存的全部扩展数据
- 服务器上的书架和阅读进度，由用户在自己的阅读 Web 中管理

## 变更

本政策如有修改，会更新在此页面，并修改上方的生效日期。

## 联系

有问题请在 [GitHub Issues](https://github.com/kukume/legado-plugins/issues) 中提出。

---

## Privacy Policy (English)

This extension is a client for a self-hosted [legado-web](https://github.com/kukume/legado-web) server. The developer runs no servers and receives no user data.

- **Stored locally in the browser only:** the server address and API key the user enters, a random device ID, reading settings, the current book and any reading progress not yet saved, the domains and CSS selectors of page elements the user picked, the sites set to show the overlay automatically, and the current chapter text (cleared when the browser closes).
- **Sent only to the user's own server**, to load the bookshelf, chapters and text and to sync reading progress. Requests carry the API key and device ID.
- **Never:** collects, stores or uploads the content of web pages or browsing history (to place the overlay it only looks at element positions, sizes, colors and whether an input is empty, and this never leaves the page); uses analytics, ads or crash reporting; shares or sells data to the developer or any third party; runs remote code.
- **Site access:** none by default. Saving the settings asks for access to the server address the user entered. A tab is accessed only when the user clicks the extension icon or presses its shortcut, or on sites the user turned on "show automatically" for and granted access to in Chrome's prompt. Access can be revoked at any time.
- **Deleting data:** clear the server address and API key in the settings, or uninstall the extension to remove all local data.
- Questions: [GitHub Issues](https://github.com/kukume/legado-plugins/issues).
