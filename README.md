# 反窃电·国网 独立 App

从「抄表器调试宝」小程序里抽出的「反窃电」单页（抄表配置 / 电流比对 / 参数配置），做成离线可用的独立安装 App。
**本仓库只管 App，不碰小程序。**

## 技术栈

- uni-app（Vue3）+ HBuilderX 5.26
- 目标平台：Android 优先；鸿蒙 NEXT 待验证后接入
- 协议：BLE 自定义帧（55/AA，CS = sum & 0xFF ^ 0xFF），645 / 698
- 无登录、无云函数：蓝牙直连设备，文件走 Android SAF，数据只存本机

## 目录

```
pages/anti-theft/anti-theft.vue   入口页，包含抄表配置 / 电流比对 / 参数配置三个 Tab
common/                           协议层与工具（大部分与小程序共用同一份代码）
api/                              蓝牙引擎、数据处理（与小程序共用同一份代码）
components/                       ble-* 连接组件与抓包日志、nav-back
uni_modules/                      仅 uni-icons
static/                           图标与图片
App.vue main.js pages.json manifest.json    App 专属，不同步
common/app-mixin.js                App 专属：固定 antiTheftBM 引擎
common/android-documents.js        App 专属：Android SAF 文件选择/保存/分享
common/log-export.js               App 专属：导出改用 SAF
common/runtime-log.js              App 专属：去掉微信环境依赖
api/bluetooth-manager.js           App 专属：单引擎 BLE 收发适配
api/bluetooth-scanner.js           App 专属：扫码连接固定反窃电引擎
```

## 与小程序仓库的关系

代码是「一份源 + 一层薄补丁」：

- 小程序仓库 `C:\Users\Sword\Desktop\小程序\电表小程序2.0` 是共享代码来源，只读参考。
- 反窃电页面在 App 端有独立改动：去掉入口页返回箭头、`wx.*` 换成 `uni.*`、鉴权混入换成 `common/app-mixin.js`。该页面不参与同步，要吸收小程序改动须手工对比合并。
- `api/bluetooth-manager.js`、`api/bluetooth-scanner.js`、`common/android-documents.js`、`common/node-import.js`、`common/log-export.js`、`common/runtime-log.js`、`common/app-mixin.js` 为 App 专属；连接组件里的 `ble-drawer.vue`、`ble-connect-panel.vue`、`bluetooth-window.vue`、`packet-log.vue` 也由本仓库维护。
- 小程序里的微信云模块（登录、自动打卡、事件上报、工作上报）已从本仓库移除，独立 App 没有云上传。
- 同步命令：

```powershell
.\tools\sync-shared.ps1 -Source "C:\Users\Sword\Desktop\小程序\电表小程序2.0"
```

同步前后都先看 `git status --short`，同步后用 `git diff` 检查改动再提交。跳过的 App 专属文件不会自动获得小程序的后续修改。

> 为什么不用 subtree/submodule：大部分功能仍按文件同步；蓝牙引擎、页面和连接组件含 App 专属修复，需要手工维护差异。

## 测试

```powershell
node tests/app-offline.mjs
node tests/app-anti-theft.mjs
node scripts/check-vue3-apis.js
```

- `app-offline.mjs`：SAF 文件选择/保存模拟、节点导入、日志导出、页面依赖扫描（禁止 `wx.*`、微信云调用）。
- `app-anti-theft.mjs`：0x22 / 0x2A 搜表回包与 0x31 网络信息解析回归（国网分支）。
- `scripts/check-vue3-apis.js`：Vue3 不支持的 API 静态检查（本页仍有 `this.$set` 提示，uni-app 有 polyfill，不阻塞）。
- 已用 HBuilderX 5.38 自带 `uniapp-cli-vite` 做过一次 `build -p app` 本地编译验证，通过。

## 任务生命周期约定

- 电流采样与电表抄读是长任务：App 退到后台时**不主动停止**（`onHide` 只设 `_pageVisible=false`，暂停画图，逻辑继续；回前台补画）。
- 只有用户点「停止采集」、页面卸载（`onUnload`）才停计时器；不要在 `onHide` 里调 `stopAllTimers()`。
- 停止后保留采样点，主按钮显示「继续采集」，点击可选「继续采集（追加）」或「重新开始（清空）」。
- 切 Tab 不中止钳表抄读任务；回到该 Tab 时结果已在表格里。

## 构建

1. HBuilderX 打开本目录
2. manifest.json → 基础配置 → appid 已获取为 `__UNI__1988E41`（2026-12-15）；换账号或迁移时须在 HBuilderX 重新获取，不要复用掌机的 `__UNI__5E51999`
3. 运行 → 运行到手机或模拟器 → Android
4. 真机验收按 `tests/Android离线验收.md`
5. 发版：发行 → 原生 App 云打包

## 已知待办

- [x] appid 已获取：`__UNI__1988E41`
- [ ] 云打包产物真机验收（见 `tests/Android离线验收.md`）
- [ ] 鸿蒙 NEXT：先做 30 分钟 BLE 冒烟，通过后再接
