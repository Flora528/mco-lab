# 多铜氧化酶实验台 —— 静态版

这是一个**纯静态网站**，不需要服务器、数据库或 Python。直接部署到静态托管后，手机只带手机就能打开使用。

## 数据存在哪里
- 进度、备注、记录表、参数、文档修改：保存在**当前设备浏览器的 localStorage**。
- 实验图片：压缩后保存在**当前设备浏览器的 IndexedDB**。
- 导出/导入 JSON 可以备份和迁移文本数据（图片索引不会跨设备迁移）。
- 每台手机/电脑的数据互相独立；如需多设备实时同步，需要另配后端（Cloudflare Workers + 数据库等）。

## 方式一：GitHub Pages（推荐）
`github.io` 地址在国内的可达性一般比 `pages.dev` 好一些，最终以手机实测为准。
1. 新建一个仓库（Public）。
2. 在仓库里通过 **Add file → Upload files** 上传本文件夹里的全部文件到根目录。
3. 进入仓库 **Settings → Pages** → Build and deployment 选择 **Deploy from a branch**；
   Branch 选择 `main`，目录选择 `/ (root)`，保存。
4. 等 1–2 分钟，地址为 `https://<用户名>.github.io/<仓库名>/`
   （仓库名若为 `<用户名>.github.io`，地址为 `https://<用户名>.github.io/`）。
5. 若国内访问不稳定，可绑定自定义域名或换其他静态托管。

## 方式二：Cloudflare Pages（上传简单）
1. 登录 Cloudflare 控制台 → **Workers & Pages** → **Create** → **Pages** → **Upload assets**（直接上传）。
2. 输入项目名，把这个文件夹里的全部文件上传（或上传整个文件夹/压缩包，按控制台提示）。
3. 点 **Deploy site**，得到 `https://项目名.pages.dev` 地址，手机打开即可。
4. 注意：`pages.dev` 域名在国内部分网络可能打不开；如遇到，可绑定自己的域名，或改用 GitHub Pages。

## 用量计算
- 网页顶部有“用量计算”标签：填写本轮各条件的 Cu/Mn 终浓度、重复数以及你的 Cu/Mn 母液浓度（M / mM / µM 可选；**Cu 和 Mn 母液都可以建多个不同浓度**，然后在每个条件里分别选择用哪个母液），会自动计算：
  - 每个条件的 Cu/Mn 母液加入量及总量；
  - 各规格离心管、接菌管、锥形瓶数量；
  - LB 培养基、NaCl、蛋白胨、酵母提取物、KA、IPTG、洗菌液、裂解液、溶菌酶、PMSF 等用量；
  - 裂解液配方组分（HEPES、NaCl 等，需先在页面里填写实际配方浓度；文档未给出 Lysis buffer 配方）；
  - Day 1 / Day 2 的灭菌时间安排。
- 计算参数会保存在浏览器里，下次打开还在。

## 手机使用建议
- 在手机浏览器打开后，选择“添加到主屏幕”，以后像 App 一样打开。
- 不要清除浏览器网站数据，否则进度和图片会丢失；重要记录请定期在“数据管理”里导出 JSON 备份。
- 图片保存在浏览器里，大量照片会占用存储空间；上传时已自动压缩。

## 文件说明
- `index.html`、`styles.css`、`app.js`：网站本体
- `data.js`：记录表 / 参数项定义
- `doc-default.js`：实验过程.md 原文（内嵌，供纯静态模式使用）
- `manifest.json`、`icon-192.png`、`icon-512.png`：主屏幕图标配置
- `.nojekyll`：GitHub Pages 用（避免 Jekyll 处理）
