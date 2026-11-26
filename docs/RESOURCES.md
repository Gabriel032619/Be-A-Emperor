# 礼部：实验资源管理

礼部（`resources`）使用 DeepSeek Harness，是丞相直属的按需服务。每个团队 run 有自己的真实会话，模型在团队配置页调整。它不轮询、不自动发实验调用、不充值、不管理员工推理渠道的 key；后者仍在原团队配置页。

礼部管理测试 API、SSH、GitHub 仓库和数据文件/URL。它可以理解用户填写的 TXT、按字段引用整理资源，并列出脱敏索引、检查配置完整性、依据真实证据登记可用状态。检查字段完整不代表实际连接成功；没有实测时状态为 unknown。资源缺口交吏部协调，必要时由丞相向用户索取。现有在途实验不迁移连接。

## 在 Paseo 编辑 TXT

在右侧“部门进度”点击 **礼部 · 资源** 信息卡片，Paseo 原生文件编辑器会打开本项目的 TXT。用自然语言填写资源、用途和限制，按 `⌘S` 保存。卡片下方的“查看礼部会话”仍可进入对话。

例如（仅为占位示例）：

```text
这个 API 用于 C4 探针，最多调用 20 次。
API 地址：https://api.example.invalid/v1
API key：请在本机填写实际值
模型：实验模型名

这台服务器用于训练，不能改动其他项目。
SSH：ssh -p 2222 -i /absolute/path/to/key researcher@host.example

仓库：https://github.com/example/research
用途：保存实验代码，推送前由丞相确认。
```

不需要写 JSON。礼部下次被调用处理资源时会理解最新 TXT，使用已有资源 ID 更新目录；不确定的字段会返回缺口。保存文件不会自动唤醒员工或执行实验。删除 TXT 中的文字不会自动删除已经登记的资源。

各项目的文件独立保存在 `~/.paseo/teams/team/resources/private/<runId>.resources.txt`，目录权限 `0700`，文件权限 `0600`。内部运行缓存 `resources.secrets.json` 由礼部工具维护，通常无须手工编辑。

本机读取工具将已识别的密钥、连接地址和字段值替换为引用编号，再给礼部理解；登记时在本机按版本和编号解析原值。密钥务必单独写在带 `API key`、`token` 或 `密码` 标签的一行，避免把未标注的敏感内容夹在说明里。SSH 私钥只填写文件路径。不要把真实凭据发送到员工聊天中。

这些是本机明文私密文件，并非加密保险库，同一系统用户仍可读取。它们与员工推理渠道配置分开，不提交 Git，也不进入看板和史官书库。只备份到可信的私密位置。

## 可选：终端录入

使用本机终端或编辑器准备一个权限为 `0600` 的导入 JSON 文件，格式如下（替换占位值）：

```json
{"id":"probe-api","kind":"api","label":"探针 API","purpose":"C4 实验","private":{"url":"https://api.example.invalid/v1","key":"REPLACE_LOCALLY","model":"YOUR_EXPERIMENT_MODEL"}}
```

然后在本机终端执行，凭据经 stdin 进入，命令行不包含 key：

```sh
node ~/.paseo/teams/team/resources/cli.mjs put --run YOUR_RUN < /absolute/private/import.json
node ~/.paseo/teams/team/resources/cli.mjs list --run YOUR_RUN
```

同一 run、同一 ID 再次导入会替换整条资源并重置观察状态；不要省略想保留的字段。导入后清理或妥善保存原始私密文件。label/purpose 只能填非敏感短描述，地址、账号及 token 都放 private 中。

| kind | private 字段 | 子进程环境变量 |
|---|---|---|
| api | url、key、可选 model | EXPERIMENT_API_URL、EXPERIMENT_API_KEY、EXPERIMENT_MODEL |
| ssh | host、user，可选 port、identityFile、password | EXPERIMENT_SSH_HOST、EXPERIMENT_SSH_USER、EXPERIMENT_SSH_IDENTITY_FILE、EXPERIMENT_SSH_PORT、EXPERIMENT_SSH_PASSWORD |
| github | url、可选 token | EXPERIMENT_GITHUB_URL、GH_TOKEN |
| data | path 或 url，可选 token | EXPERIMENT_DATA_PATH、EXPERIMENT_DATA_URL、EXPERIMENT_DATA_TOKEN |

SSH 只引用已有私钥的绝对路径，不保存私钥正文；密码可单独登记，不自动关闭主机指纹校验。GitHub URL 不嵌入 token。私有 URL 不附加含凭据的查询参数。

## 员工使用

常驻 prompt 在实验资源有需求或认证失败时触发礼部，无需反复提示。当前进行中的回合不插入新指令；下一次自然工单边界加载最新规则。

```sh
paseo-team resolve --run YOUR_RUN --role resources
node ~/.paseo/teams/team/resources/cli.mjs check --run YOUR_RUN --id probe-api
node ~/.paseo/teams/team/resources/cli.mjs exec --run YOUR_RUN --id probe-api -- python3 experiment.py
```

实验程序从环境变量取值；凭据不经模型参数或命令参数传递。运行入口校验 run 与调用员工归属，不提供公开的“打印凭据”命令；捕获输出并遮盖原值及常见编码，单次最长 5 分钟、输出上限 1 MiB。程序仍必须禁止输出请求头/环境、不要把凭据写入产物；遮盖不能代替程序自身的保密规范。长期远程作业应由原有受控提交脚本提交后退出。

礼部只记录配置状态及有来源的观察，不自动联网检测或唤醒其他员工。真实 SSH/API/GitHub 操作沿用已有工单的授权、预算和远端权限；此入口不会额外授权 push、改服务器或实验。
