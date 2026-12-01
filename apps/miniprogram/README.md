# PsyPrac 微信小程序

原生微信小程序（WXML / WXSS / JavaScript），当前是**页面与交互体验版**。

## 现在能看什么

- 首页：无需登录即可浏览卡片范围、预览数量和体验背卡；评分不落库，页面会提示登录后保存进度
- 登录页：邮箱登录/注册/找回密码为主，微信一键登录作为「快捷登录（可选）」放在下方；微信登录只调用 `wx.login` 获取账号标识，不获取头像、昵称、手机号
- 底部 Tab：**卡片 / 生词本 / 我的**
- 记忆卡片首页：右上角下拉选择背诵范围，默认全部单元；从「全部单元」状态点某个 Unit 会只选该 Unit 并自动收起，再打开可继续追加其他 Unit；卡片展示概念总数，来自 `/flashcards/preview`
- 翻卡学习页：术语、IPA、单元名下一行右侧「星级重要度 + 蓝色喇叭 + 笔记本」、认识了 / 还不熟；还不熟按钮使用红底白字
- 生词本：背卡时点笔记本图标收藏单词；游客保存在本地，登录账号使用服务端生词本并自动合并游客收藏；默认显示短释义，点击展开长解释和来源，下滑自动加载更多，支持移除
- 我的页面：游客显示登录入口；登录后显示账号状态、我的卡片、笔记、知识当前仍不熟悉、关于与版本；关于列表中的「体验完整版」会显示网页版地址，确认后复制到剪贴板
- 笔记：背卡卡片右下角「添加笔记」入口，展开后可输入、保存或取消；已有笔记会回填原文；登录后保存到服务端；「我的 → 笔记」分页查看全部单词卡笔记
- 仍不熟悉列表：与生词本一致，默认显示短释义和「查看更多」，展开长解释、来源和最近复习时间
- 我的卡片：新建/编辑/删除个人卡片，并进入「我的卡片」连续背诵（使用 `/flashcards/custom` 接口）
- 仍不熟悉列表：列出最近一次评分为「还不熟」、之后没有再点「认识了」的词条

当前数据模式：

- 登录：邮箱密码/验证码，或微信一键登录；微信登录通过 `POST /api/v1/auth/wechat/login`
- 学习页使用登录后的 `GET /api/v1/flashcards/next?client=miniprogram`：到期优先、新卡不限、Leitner 间隔
- 我的卡片使用 `/api/v1/flashcards/custom`、`/custom/next`、`/custom/{id}/review`
- 生词本目前保存在小程序本地存储（按用户 ID 区分），换设备不会同步
- 「我的 → 知识当前仍不熟悉」读取 `flashcard_reviews.last_rating = 'again'`，只展示当前状态，不保留历史
- 卡片首页仍用公开预览接口做范围统计与教材展示，支持 `units=methods,1,2` 多选
- Web 端每日新卡上限默认 60 张（账号级、多单元共享）；小程序端通过 `client=miniprogram` 跳过该上限，可以一直背
- 登录会话按设备类型限制：电脑 / 手机 / 平板各只能保留一台，同类型新登录会让旧登录失效
- 绑定已有邮箱账号时，当前账号的做题/背卡/笔记/生词本会在后台合并到邮箱账号；同一个词、同一条笔记以邮箱账号原有内容为准，背卡次数和学习统计累加，互不覆盖
- API 连不上时自动显示本地示例卡片，此时评分不落库

## 本机运行

1. 启动 API：

```bash
cd apps/api
PYTHONPATH=. ../../.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

2. 微信开发者工具导入目录：

```text
apps/miniprogram
```

3. `project.config.json` 的 `appid` 已设为正式小程序 AppID `wx091224c3dda202ca`。只导入 `apps/miniprogram` 这一层；`apps/miniprogram/miniprogram/project.config.json` 只是同项目内的兼容配置，不要在开发者工具里单独导入它，否则会出现两个不同 AppID 的工程。

4. 开发者工具 → 详情 → 本地设置：

- 勾选「不校验合法域名、web-view、TLS 版本以及 HTTPS 证书」
- 确保 `project.config.json` 的 `setting.urlCheck` 为 `false`

5. `miniprogram/config.js` 会按运行环境选择 API 地址：

```js
// 开发者工具（develop）→ http://127.0.0.1:8000
// 体验版/正式版 → https://api.psyprac.com
```

想在开发者工具里直接用**生产 API + 微信登录**测试时，把 `config.js` 顶部的：

```js
const API_BASE_URL_OVERRIDE = "";
```

改成 `"https://api.psyprac.com"`，重新编译即可；测试完改回空字符串恢复本地 API。这个模式会读写生产账号数据，请用测试微信/测试账号。


## 真机 / 体验版测试

1. 微信公众平台 → **开发管理 → 开发设置 → 服务器域名**：
   - `request 合法域名`：`https://api.psyprac.com`
   - `downloadFile 合法域名`：`https://api.psyprac.com`（卡片音频/图片）
   - 域名已完成 ICP 备案后才能保存；刚备案通过时若提示未备案，可隔天再试。
2. 开发者工具登录该小程序账号，点击「上传」，填写版本号。
3. 微信公众平台 → 管理 → 版本管理 → 开发版本 → **设为体验版**，并添加体验成员。
4. 手机扫码打开体验版。体验版的 `envVersion` 是 `trial`，`config.js` 会自动使用 `https://api.psyprac.com`。
5. 登录方式：微信一键登录，或邮箱 + 密码/验证码。

注意：

- 开发者工具的「预览」二维码属于开发版，真机上仍按 `develop` 处理，会去连 `127.0.0.1`，手机打不开；真机测试请走「上传 → 体验版」。
- 小程序备案审核中不影响开发工具联调和体验版内部测试；**提交审核和发布正式版**需要备案通过。
- 微信一键登录要求 `project.config.json` 的 AppID 与后端 `WECHAT_MINI_APPID` 一致，并且当前微信已绑定为小程序开发者/体验成员。


## 已知限制

- 开发者工具「预览」真机仍走 `develop` 环境，连不到本机 `127.0.0.1`；真机联调请使用体验版。
- 体验版/正式版会强校验服务器域名；开发者工具的「不校验合法域名」只对工具生效。
- 微信一键登录要求 AppID/Secret 与后端一致，且开发者微信已绑定该小程序账号；不满足时可用邮箱登录。
- 部分 Android 机型的系统字体可能缺少个别 IPA 字符；后续可加 Charis SIL/Doulos SIL 子集字体。
- 真机播放音频需要使用可访问的 HTTPS 地址；本机 `127.0.0.1` 只在开发者工具里预览。

## 页面结构

```text
miniprogram/
  pages/login/         邮箱登录 + 微信快捷登录
  pages/cards/         卡片首页 + Unit 范围选择
  pages/wordbook/      生词本（游客本地 / 登录后服务端）
  pages/study/         连续翻卡学习（官方卡片 / 我的卡片共用）
  pages/me/            我的 + 我的卡片 + 笔记 + 不熟入口
  pages/notes/         单词卡笔记列表（分页）
  pages/my-cards/      我的卡片列表 + 新建/编辑
  pages/unfamiliar/    知识当前仍不熟悉列表
  custom-tab-bar/      自定义底部导航（卡片 / 生词本 / 我的）
  services/api.js      鉴权、卡片、评分、笔记、生词本、我的卡片、不熟列表
  services/wordbook.js 生词本本地缓存 + 服务端同步
  assets/icons/        笔记本与卡片笔记 SVG 图标
  config.js            品牌、API 地址
```

## 下一步

1. 如需按单元筛选「仍不熟悉」列表，再给 `/flashcards/unfamiliar` 增加 `units` 参数
2. 小程序备案通过后提交审核并发布正式版

