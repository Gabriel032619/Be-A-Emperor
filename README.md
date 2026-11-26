# Be A Emperor · 皇帝的 AI 团队

把任务交给丞相，由吏部组织执行；你保留目标、预算和关键批准权。

这是基于 **Paseo** 的多 harness 团队设计与本地实现：岗位 prompt、两层派工、双御史核查、砖接替、史官书库、上下文维护、用量监督，以及随任务变化的团队看板。来自实际运行系统的可移植整理版，发布包不包含任何个人项目、聊天历史、API key 或运行中的 agent ID。

> **兼容范围：Paseo 0.11.2，macOS。** 插件固定为 `>=0.11.2 <0.12.0`。较新 Paseo 已改变插件接口，不能直接假设兼容；请先做迁移和测试。Windows 尚未适配。模型、网关和账号是否可用，由你实际配置的服务决定。

## 团队怎么工作

```mermaid
flowchart TD
    User[你 · 目标 / 预算 / 关键批准] --> Lead[丞相 · 设计与裁决]
    Lead --> Dispatch[吏部 · 有界派工与验收]
    Dispatch --> Engineer[工部 · 工程实现]
    Dispatch --> Code[将作监 · 代码核查]
    Dispatch --> Research[格物院 · 文献与证据]
    Dispatch --> Ideas[参谋院 · 新思路]
    Dispatch --> Visual[画院 · 绘图]
    Dispatch --> Writer[翰林院 · 写作]
    Lead --> ReviewerA[御史甲 · 独立核查]
    Lead --> ReviewerB[御史乙 · 独立核查]
    ReviewerA <--> ReviewerB
    Brick[砖 · 故障接替] -.经交接接替岗位.-> Dispatch
    History[史官 · 独立书库 / 交接核验] -.证据校验.-> Lead
    Sentinel[东厂 · 进度与停滞监督] -.停滞信号.-> Lead
    Lead --> Resources[礼部 · 实验 API / SSH / 仓库 / 数据]
    Treasury[户部 · 余额 / token / 上下文] -.用量报告.-> Dispatch
    Treasury -.低余额提醒.-> Lead
```

| 员工 | 职责 | 默认 harness 家族 |
| --- | --- | --- |
| 丞相 | 定目标、设计方案、关键决定、最终验收 | Claude Code |
| 吏部 | 执行合同、按需派工、维护任务板、安排上下文维护 | ZCode / GLM |
| 工部 | 工程实现、复现、调试 | Codex |
| 将作监 | 代码检查、调用关系、影响分析 | Kimi Code |
| 格物院 | 文献检索、来源核查、反证 | DeepSeek Harness |
| 参谋院 | 不同机制的候选、最小证伪实验 | Antigravity / Gemini |
| 画院 | 科研绘图与视觉表达 | Kimi Code |
| 翰林院 | 论文、说明文档、报告 | DeepSeek Harness |
| 砖 | 接替故障员工，继承原岗位边界 | Kimi Code |
| 御史甲 / 御史乙 | 独立评审、交换质询、回报共识与分歧 | Codex / Claude Code |
| 东厂 | 查询进度，后台发现全员持续空闲时提醒丞相 | DeepSeek Harness |
| 史官 | 检索持久档案、核验压缩与换 session 的交接证据 | DeepSeek Harness |
| 礼部 | 管理实验资源索引，凭据独立私密存放；按需查询 | DeepSeek Harness |
| 户部 | 监控余额和 token；用量问题交吏部处理 | DeepSeek Harness |

具体模型版本不写死在角色 prompt 中。安装时填写可用模型，之后在 Paseo 或团队配置页调整。

## 你能得到什么

- **按次启用团队**：`/team` 使用团队，`/solo` 或无标记提问默认由丞相单独处理。
- **按需派人**：不会为了“全员参与”把简单任务变成十几轮讨论。
- **项目隔离**：每个 run 绑定自己的员工、史官、东厂和书库。同一目录的不同 run 也分别核对归属；缺绑定时不会回退到别的团队。
- **接替可见**：砖接替后移入原岗位；原员工进入看板的被替代区。
- **看板与部门侧栏**：新团队自动绑定所在项目的看板入口和进度侧栏；拓扑为固定布局。
- **少带历史**：史官通过本地 FTS5 检索取回相关证据，完整记录留在磁盘；上下文上限可逐员工配置。
- **余额按渠道显示**：各渠道下面列出员工及模型；未接入额度接口的渠道显示占位符。余额默认每 120 秒查询一次。
- **可核查的维护**：摘要不算压缩。需要原生 compact 成功证据及下一次真实输入用量；换 session 还需交接和写入归属确认。

## 开始使用

1. 按 [安装说明](docs/INSTALL.md) 准备 Paseo、各 harness 和模型 ID，先生成配置预览。
2. 安装程序与插件，在本机填写共享网关 URL/key。Codex 默认继续使用自己的账号。
3. 在目标项目选择 **丞相** profile，新建对话，发送：

```text
/team
请为当前项目做一个小型工程验收：先检查目录，提出一个可独立验证的小改动，
由吏部只派一名合适员工执行，再核查结果并汇报。
不安装依赖、不调用付费实验 API、不提交或推送代码。
请先报告本 run 的丞相、吏部、史官、东厂和看板绑定，按真实证据推进。
```

如果想先观察不改文件，直接使用 [只读演练 prompt](examples/first-task.txt)。研究选题示例在 [research-idea.txt](examples/research-idea.txt)。

普通单人问题：

```text
/solo 请解释刚才方案中的一个术语，不派工。
```

后续自动通知继续处理当前已授权工单，不视为新的用户授权。只有超出既有目标、预算或权限的决定才应交给你。

## 文档与源码

- [安装与依赖](docs/INSTALL.md)
- [日常使用、配置与排错](docs/USAGE.md)
- [架构、绑定与交接协议](docs/ARCHITECTURE.md)
- [上下文与费用控制](docs/CONTEXT.md)
- [科研 skills 的岗位分配](docs/SKILLS.md)
- [验证范围与已知限制](docs/VALIDATION.md)
- [依赖、来源与发布边界](docs/PROVENANCE.md)
- [共同 prompt](runtime/team/team.txt) 与 [岗位 prompts](runtime/team/roles/)

`runtime/` 是安装模板，含 `__PASEO_HOME__` 等路径占位符。先由安装器渲染，不能直接把模板目录作为已安装插件运行。

本仓库没有携带模型服务或其付费额度。余额接口、原厂历史导出和图像能力均有后端差异；不支持的字段明确显示未知，不伪装成零成本或完整备份。

支持在团队配置中设置共享或员工专用备用 API key；主 key 明确额度耗尽时自动切换。使用方式和已有会话迁移边界见 [备用 Key](docs/USAGE.md#备用-key)。

实验资源录入与使用见 [礼部使用说明](docs/RESOURCES.md)。
