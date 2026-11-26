# 使用说明

## 日常对话

选择丞相 profile。当前消息以 `/team` 开头时使用团队；`/solo` 或无标记的新问题默认单人。自动完成通知继续原已授权任务，不把随后的普通问题转交全队。`/team` 入口按丞相 ID 形成 run；同一丞相会话复用该 run。新目标需要独立团队时，新建丞相会话。

丞相负责设计和验收，吏部负责执行合同。你可以直接给目标、边界、交付物和预算，而不用每次重复告诉员工如何压缩、检索、交接。常驻规则位于 `team.txt`、`roles/` 和 `treasury/usage/PROTOCOL.txt`。

一个工单合同至少包含：

```json
{
  "task_id": "inspect-entry",
  "goal": "定位程序入口并提供证据",
  "known_facts": [],
  "inputs": ["README.md"],
  "scope": {"read": ["src", "README.md"], "write": []},
  "acceptance": ["给出入口路径与调用关系，未核实项明确标注"],
  "attempted": [],
  "deliverables": ["简短报告与来源路径"],
  "escalation": "来源缺失或权限未决时报告，不猜测"
}
```

实际创建使用 `paseo-team prepare → Paseo 原生 create_agent → paseo-team register`，保留原生父级。`prepare` 输出最终调用参数，不能拿示例 JSON 直接冒充已经派工。

## 看板

新团队由插件自动绑定本项目的看板入口及部门侧栏。拓扑是独立页面，固定布局；箭头区分原生父级、已确认派工、阶段回报和御史辩论。仅凭一段计划文字不会产生“正在工作”的箭头。

砖接替必须先完成 takeover 登记。看板将砖放到被接替岗位，旧员工进入被替代区。它改变的是可视化职责归属，不篡改原生父子关系。

“待处理工单”只展示需要用户批准的丞相请求，包含具体原因和负责人。员工的内部阻塞继续由吏部/丞相处理，不一律推给用户。

## 配置模型和连接

团队配置页可以逐员工设置模型、支持的 harness、共享/专用 URL 和 key，以及上下文策略。Codex 默认账号模式。具体模型也可在 Paseo profile 调整；现有员工的实际模型与新会话默认值分别显示。

连接更改默认影响新会话。旧会话不自动重启；Kimi 通过版本化连接模型条目保留旧配置，下一会话选新条目。多个员工共用同一渠道时，余额区按渠道分组，下面列员工及模型。

key 保存在本机受限文件中，浏览器响应只显示是否配置；不要截图或复制包含 key 的原始文件。

## 备用 Key

在看板 **配置 → 共享网关 → 共享备用 Key** 填入备用 key，并启用“主 Key 额度耗尽时自动切换”。员工使用专用 URL/key 时，在该员工的专用连接里单独填写备用 key。备用 key 沿用该连接的 URL、模型和 harness；Codex 的 GPT 账号不参与此切换。

- 留空保留已有备用 key，可关闭或删除；key 不回显，不写入 prompt。共享备用 key 保存在本机 `shared-api.json`，员工专用备用 key 通过 `config.secrets.json` 中的引用保存，权限为 `0600`。
- 启用后，新会话通过本地 `127.0.0.1` 转发服务请求网关。只有完整 JSON 错误明确表示余额/额度耗尽，才用备用 key 重试同一 API 请求一次，并保持后续请求使用备用 key。普通限流、认证错误、服务故障、超时以及已开始输出的流式响应不重试。
- 配置页显示当前选中的 key、切换时间和原因；渠道余额及户部查询跟随选中的 key，每两分钟刷新。低于告警阈值不触发切换。
- 充值后点击“充值后切回主 Key”。也可更换主/备用 key；新凭据组合会从主 key 开始。备用也耗尽则返回错误，不在两个 key 间循环。
- **首次启用不会改动正在运行的会话**：已有 Claude、ZCode、DeepSeek、Antigravity 员工在安全工单边界重新加载；Kimi 选择新生成的连接条目或在下一会话使用它。已接入转发服务的会话无须重新加载就能自动切换 key。旧直连会话仍会用旧 key，因此此期间余额页显示的是新连接当前选中的 key，并不证明每个旧会话已经迁移。

转发服务独立于看板进程，重载看板不会杀掉在途 API 请求；看板后台每五秒检查服务健康。服务若意外退出，在途请求会失败且不会自动重放，恢复后后续请求使用同一端口。运行状态位于 `configuration/key-router/`，不要将此目录提交至 Git。

无法查询网关余额时，切换仍可依据明确的 API 额度错误。返回 HTTP 200 并把额度错误混在流里的网关，不会自动重试，以免把已执行的操作重复发送。真实网关错误格式需在使用时验证。

## 额度

默认每 120 秒查询一次。`shared-api.json.quotaManagerUrl` 可指定与你 API URL **同源、HTTPS** 的额度管理器，例如 `https://gateway.example/quota_manager/`，适配器会 GET `api/v1/quota`。返回 schema 见 `dashboard/quota.mjs`；这不是所有 OpenAI 兼容网关的通用余额 API。

没有兼容接口就保留占位符。不得为了查余额把 key 发到另一个域名。自定义渠道可在团队配置 `quotaSources` 中保留 manual 占位。默认低余额阈值 50 元；可在团队配置 → 各渠道低余额提醒中为每个 API origin 单独设置金额和开关。只有已识别的人民币额度才按人民币规则报警。不同渠道独立去重、恢复和重新布防；修改一个渠道不会改变其他渠道。

DeepSeek 官方渠道使用 `https://api.deepseek.com` 和模型 ID `deepseek-flash`（V4.1 Flash），余额通过同源 `/user/balance` 查询。官方 key 只保存在本机专用连接中，不作为仓库默认值发布。

可向户部明确提出“把 DeepSeek 官方渠道低余额提醒改为 5 元”，其工具参数为 `channelOrigin=https://api.deepseek.com`、`thresholdCny=5`；其他渠道保持原值。也可提出“把默认低余额提醒改为 80 元”。它先读取设置 revision，再写入新阈值；自动告警复核回合不允许修改设置。token 与上下文问题交吏部，余额低于阈值交丞相告知用户。

## 员工登记与定位

`register` 从原生 SDK 获取真实 workspace、labels 和父级，不依赖 Paseo 0.11.x CLI `inspect` 的简略展示字段。每次原生创建后都应登记；同岗位不同工单可以并行，并保留按 agent ID 的 `state.members` 记录。同工单换人仍需明确交接，不静默覆盖。

```bash
paseo-team resolve --run YOUR_RUN_ID --role writer
paseo-team resolve --run YOUR_RUN_ID --role research --task-id YOUR_TASK_ID
```

查询只在本 run 内进行，核验项目、workspace、角色、原生父级和归档状态。并行岗位没有唯一目标时要求明确工单；协调员查询返回当前接替者（包括砖），不按显示名称跨项目搜索。找不到员工时先修复登记；不能把“逻辑记录在说明文档里”当作真实绑定成功，也不自动重跑已完成任务。

## 停滞与故障

东厂后台观察全员空闲，不每次都调用模型。默认持续 5 分钟触发，冷却 15 分钟，每轮最多 2 次、每小时最多 3 次；会尊重暂停、等待用户和已完成状态。

```bash
paseo-team watchdog --run YOUR_RUN_ID
paseo-team watchdog --run YOUR_RUN_ID --state paused --reason "用户暂停"
```

只有丞相或本地维护者可修改整体状态。等待外部事件用 `waiting_external` 并带 `--until`。未知结果和权限未决先核实，不按“故障”交给砖重跑。

## 常见问题

| 现象 | 先检查 |
| --- | --- |
| 没有自动团队 | 当前是否丞相 profile，消息是否以 `/team` 开头，direct-entry 是否 running |
| 有计划无员工 | 查看 state 和原生 ID；要求吏部执行已有合同，不重复 start |
| 史官 scope mismatch | 显式 resolve 当前 run，核对四项身份，不使用旧项目 ID |
| 史官归档不存在 | team-history 状态、services/HEALTH.json、对应 archive/HEALTH.json |
| 东厂/史官/户部模型选择显示错误 | 更新服务启动器；模型目录探测没有员工 ID，应只读模型配置，不按业务派工要求绑定项目 |
| 哨兵答完仍转圈，停止按钮无效 | 先核对原生 status 和 activeTurn；若已 idle 且无活动回合，重建客户端窗口以清除发送状态残留，不重启 daemon 或停止其他员工 |
| `provider_not_configured` | 独立检查账号、模型 ID、网关协议；不要自行换账号绕过 |
| 额度为空 | 是否支持对应 schema、同源、key 可用；未知不当 0 |
| 看板上下文仍很大 | 核对当前 session ID、原生 compact 完成记录与下一次真实 input，摘要不算压缩 |
| 插件加载失败 | 检查版本范围和日志；0.12+ 需要迁移 API |

开发日志可用 `paseo plugin logs 插件ID`；不要把原始凭据文件、运行书库或完整会话直接上传到 issue。

哨兵支持从相同 DeepSeek 原生 session 回放聊天问答。重新加载时只读取该 session 的本地记录，校验项目路径，排除监测快照、系统提示和压缩检查点；不会重新发送历史给模型。Paseo 的回放时间可能显示为加载时刻，实际事件时间以原生档案和报告中的观察时间为准。

## 实验资源

礼部负责测试 API、SSH、GitHub 和数据资源的脱敏索引、配置核查与状态登记；只在需要时调用。私密录入、环境变量使用和权限说明见 [礼部使用说明](RESOURCES.md)。
