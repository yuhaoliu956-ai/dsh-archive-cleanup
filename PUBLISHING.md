# 发布与上架说明

插件当前版本为 `0.2.0`，许可为 MIT。要让别人安装并使用，推荐顺序是：

1. 建一个公开的 GitHub 仓库，并推送本目录；
2. 发布到 npm，这样用户只需在 **Plugins → Add plugin** 输入包名；
3. 让社区插件目录收录仓库（通常通过 GitHub topic 或 PR）。

## 1. GitHub

建议仓库名：`dsh-archive-cleanup`，公开仓库（public）。

目标仓库：<https://github.com/yuhaoliu956-ai/dsh-archive-cleanup>。在 GitHub 建好空仓库后，在插件目录执行：

```powershell
git init -b main
git add .
git commit -m "feat: archive cleanup plugin with attachment recycling"
git remote add origin https://github.com/yuhaoliu956-ai/dsh-archive-cleanup.git
git push -u origin main
```

然后：

- 在仓库 **About → Topics** 添加 `dsh-plugin`、`deepseek-harness`；
- `package.json` 里的 `repository`、`homepage`、`bugs` 已填成这个仓库地址；
- 在 Releases 里创建 `v0.2.0`，上传本地的 `dsh-archive-cleanup-0.2.0.tgz`（或 zip）作为可下载附件。

## 2. npm

```powershell
npm login
npm view dsh-archive-cleanup version
npm pack --dry-run
npm publish --access public
```

- 如果 `dsh-archive-cleanup` 已经被占用，需要改用未被占用的包名（例如 `@<你的npm用户名>/dsh-archive-cleanup`）；同时要更新 `package.json` 的 `name` 和 `cordis.patch.yml` 里插入行的 `name`。
- 发布前请确认 `repository` 字段已经填好，插件目录会自动用它关联 GitHub 仓库。
- 当前会话环境访问 npm registry 超时，因此本次没有代为执行 `npm publish`。

## 3. DSH 插件市场 / Discover

DSH 的 **Discover** 是索引源机制：客户端可以添加一个 `index.json` 索引地址；第三方插件通常通过社区目录被收录，再由目录生成索引。常见渠道：

- **GitHub topic `dsh-plugin`**：据社区发布指南，多个社区目录会自动抓取带这个 topic 的公开仓库，做静态校验后收录，成本最低。
- **awesome-dsh-plugin / dsh-market 等社区目录**：向对应仓库提交收录；例如 awesome-dsh-plugin 当前使用一个插件一个 YAML 文件（`data/plugins/<owner>__<repo>.yml`）的 PR 方式。具体字段和入口以该目录当时的贡献指南为准。
- **DSH Plugin Hub** 等社区站点：通常也支持提交仓库；是否需要 npm 包、是否有审核，以其页面说明为准。

静态收录通常会检查：

- 公开仓库，默认分支上有 `package.json`；
- 非空的 `dsh.bundle.patch`，且 patch 文件确实在默认分支；
- `locale/en.json`、`locale/zh.json` 等展示元数据、图标、README/详情页；
- `engines.dsh` 版本范围、MIT/开源 LICENSE；
- `package.json` 的 `repository` 与仓库地址一致。

本插件已具备这些文件；发布前还需要实际仓库地址和 npm 包（若目录要求）。

参考入口（规则可能变化，请以当日页面为准）：

- <https://github.com/dsh-market/dsh-market>
- <https://github.com/awesome-dsh-plugin/awesome-dsh-plugin>
- <https://dsh-plugin.org>
