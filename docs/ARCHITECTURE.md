# 架构与数据契约

## 三种不同的数据

**配置**定义岗位默认模型、harness、连接和额度；**任务板**定义这个 run 的实际员工、工单和接替；**原生 Paseo 状态**定义真实会话、父级、权限与运行状态。三者不能互相冒充。

岗位 prompt 决定什么时候使用员工。`role-bindings.json` 只映射 role → profile，实时 profile 决定创建时的模型和参数；创建后的实际会话由 Paseo 管理。模型选择不是把所有厂商放进一个统一聊天代理，而是保留各自原厂 harness。

## 两层执行与独立监督

丞相 → 吏部 → 按需 worker；丞相直属御史、史官、东厂、户部和礼部。普通 worker 的 Paseo 派生工具关闭。双御史有自己的原厂检索与计算能力，由本地 runner 交换报告，避免互相不断唤醒。最终意见回丞相，不自行批准实验。

模型处理判断，程序处理去重、计时、归档、状态订阅与身份核对。空闲服务创建不等于开始模型调用。权限等待、用户暂停、未知外部结果不是可自动绕过的故障。

## 四项绑定

每个服务和员工核对 `(runId, workspaceId, cwd, nativeParent)`，服务另核对角色与 agent ID。同一目录可能有多个 run，cwd 不能独立作为路由键。

```text
teams/team/runs/<runId>/state.json           当前任务名册与工单
teams/team/history/bindings.json            run → 独立史官
teams/team/sentinel/bindings.json           run → 独立东厂
teams/team/resources/bindings.json          run → 独立礼部
teams/team/treasury/bindings.json           run → 独立户部
teams/team/review/rosters/<runId>.json       本 run 的两位御史
teams/team/history/archives/<runId>/        本 run 的书库与交接包
teams/team/dashboard/view-bindings.json     run → 项目看板入口
```

`services/enroll.mjs` 使用确定性 ID 和创建幂等键，先预留绑定，再核对真实 agent，然后在与任务板共用的文件锁下登记。重载和重试不会创建第二位史官；已有错误归属明确报错。它不重写业务工单或扩大授权。

禁止把全局 `history/agent.json` 当派工入口；CLI 查询显式 `--run`。史官/东厂/户部启动按自己的 Paseo agent ID 选绑定。显式带错误 run 的请求在支持的专用入口被拒绝。任务数据只是证据，不能覆盖岗位规则。

这些是应用层一致性检查，不是恶意本机代码的安全隔离。需要强隔离时应增加 OS 账号、容器或文件权限边界。

## 交接、压缩与历史

独立 recorder 订阅可导出的历史与任务板，SQLite 保存版本与哈希链，生成 immutable 交接包。FTS5 是本地全文检索，不是向量语义 RAG；无需为了检索外发完整项目历史。

史官只有四个只读工具。查询先固定 checkpoint，再核对原始目标、用户约束、预算、在途和写入归属。旧版材料、缺失材料和模型摘要都不能替代证据。检索默认4段、最多5段，每轮检索/原文回传共8000字符。

压缩与换 session 的完整流程见 [上下文说明](CONTEXT.md)。报告必须匹配 run、目标 agent/session、续接卡 hash 和史官身份；另一项目的“通过”报告不能批准本项目压缩。

## 看板的数据来源

看板通过本地 HTTP + SSE 展示状态，Paseo 插件负责项目入口与部门侧栏。读取限制在 localhost 并核对会话 cookie/Origin；配置写入独立校验。拓扑边依据原生父级、已确认投递和真实辩论记录，不根据自然语言猜测派工。

接替是显式事件：活动岗位映射到砖，旧员工保留在被替代区；数据仍保留原生父级来源。渠道余额与员工岗位分开，避免把一个共享 key 的余额重复计算为多份预算。
