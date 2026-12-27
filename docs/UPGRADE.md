# 升级与兼容检查清单

插件当前声明的 DSH 版本范围是 `^0.4.0-rc.1`，运行时版本以 DSH 的 `engines.dsh` 检查为准。

每次 DSH 升级后，按顺序做：

1. 读 DSH 安装目录的 `docs/upgrade-guide/README.md`，只检查会触及以下面的条目：
   - `workspaceRegistry` 的归档、取消归档、永久删除、工作区和环境读取；
   - `sessionQuery` 的日志与标题读取；
   - `workspace/session-archived`、`workspace/session-unarchiving`、`workspace/session-deleted` 事件参数；
   - `workspaceChanges` 的摘要与 diff；
   - `sidebar.panellist`、`sidebar.panellist.trailing`、`main`、`sidebar.workspaces.session.menu.item`、`shell.overlay` 插槽；
   - `session_projcache`、`session_auto_resume` 存储域和附件目录布局。
   - 附件回收：`attachments/v1/objects`、`attachments/v1/file-objects`、`attachments/v1/files` 的布局，以及 `sessionQuery.listSessions` / `readSession` 返回的 `attachmentId` 引用格式；任何一项不匹配时附件回收应跳过并保留附件。
2. 在临时 profile 中用测试会话跑回归：
   - 自带“归档”是否套用默认策略；
   - “归档并设置清理…”是否保留自定义策略；
   - 7/30 天到期是否只处理勾选项；
   - 手动删除是否先移工作文件到回收站，再删除会话；
   - 批量删除是否先校验全部所选会话和文件、再逐个处理；单个会话失败时是否保留其余结果并报告失败项；
   - 批量删除时“全选”是否只选可清理文件，未勾选的会话是否保留；
   - 删除会话后，被删会话独有的附件是否删除、仍被剩余会话引用的附件是否保留；请求图片缓存是否按预期清空；
   - “附件回收”页签的扫描统计、10 分钟保护期和清理结果是否与磁盘一致；
   - 共用、来源不确定、已变化、工作区外文件是否拒绝自动清理；
   - 投影缓存和自动恢复标记是否定向清理；
   - 应用重启后是否补扫到期项；
   - 不兼容时是否拒绝加载或禁用深度清理，而不是误删。
3. 通过后更新 `engines.dsh` 和本文件的版本记录；未通过就保留旧范围，不要申请版本豁免。

## 已知版本记录

- DSH `0.4.0-rc.1`：核心流程、批量删除、附件引用计数回收的后端测试已完成；真实界面的批量删除和附件回收页签待用户验收。

## 当前深度清理状态

- 投影缓存：启用，按会话 id 定向删除。
- 自动恢复标记：启用，清理 `running` 表中对应会话。
- 附件引用计数回收：启用；删除会话时按剩余会话引用保留共用附件，并清空请求图片缓存。“附件回收”页签可手动扫描并清理历史未引用附件。
- 工作树：交给 DSH 归档流程处理；插件只提示，不自动删除 checkout 或分支。
