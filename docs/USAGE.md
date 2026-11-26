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

## 额度

默认每 120 秒查询一次。`shared-api.json.quotaManagerUrl` 可指定与你 API URL **同源、HTTPS** 的额度管理器，例如 `https://gateway.example/quota_manager/`，适配器会 GET `api/v1/quota`。返回 schema 见 `dashboard/quota.mjs`；这不是所有 OpenAI 兼容网关的通用余额 API。

没有兼容接口就保留占位符。不得为了查余额把 key 发到另一个域名。自定义渠道可在团队配置 `quotaSources` 中保留 manual 占位。默认低余额阈值 50 元；只有已识别的人民币额度才按人民币规则报警。

可向户部明确提出“把低余额提醒改为 80 元”。它先读取设置 revision，再写入新阈值；自动告警复核回合不允许修改设置。token 与上下文问题交吏部，余额低于阈值交丞相告知用户。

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
| `provider_not_configured` | 独立检查账号、模型 ID、网关协议；不要自行换账号绕过 |
| 额度为空 | 是否支持对应 schema、同源、key 可用；未知不当 0 |
| 看板上下文仍很大 | 核对当前 session ID、原生 compact 完成记录与下一次真实 input，摘要不算压缩 |
| 插件加载失败 | 检查版本范围和日志；0.12+ 需要迁移 API |

开发日志可用 `paseo plugin logs 插件ID`；不要把原始凭据文件、运行书库或完整会话直接上传到 issue。
