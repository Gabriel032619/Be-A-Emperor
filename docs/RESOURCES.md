# 礼部：实验资源管理

礼部（`resources`）使用 DeepSeek Harness，是丞相直属的按需服务。每个团队 run 有自己的真实会话，模型在团队配置页调整。它不轮询、不自动发实验调用、不充值、不管理员工推理渠道的 key；后者仍在原团队配置页。

礼部管理测试 API、SSH、GitHub 仓库和数据文件/URL。它只有三项工具：列出脱敏索引、检查配置完整性、依据真实证据登记可用状态。检查字段完整不代表实际连接成功；没有实测时状态为 unknown。资源缺口交吏部协调，必要时由丞相向用户索取。现有在途实验不迁移连接。

## 凭据存放与录入

独立文件：`~/.paseo/teams/team/resources/private/resources.secrets.json`，目录权限 `0700`，文件权限 `0600`，按 run 分区。它与员工的 `config.secrets.json` 分开，排除 Git、看板和模型工具输出。不要把真实凭据发送到任何员工的聊天中。该文件为本机明文私密文件，并非加密保险库；同一系统用户仍可读取。只备份到你信任的私密位置。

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
| ssh | host、user、identityFile，建议 port | EXPERIMENT_SSH_HOST、EXPERIMENT_SSH_USER、EXPERIMENT_SSH_IDENTITY_FILE、EXPERIMENT_SSH_PORT |
| github | url、可选 token | EXPERIMENT_GITHUB_URL、GH_TOKEN |
| data | path 或 url，可选 token | EXPERIMENT_DATA_PATH、EXPERIMENT_DATA_URL、EXPERIMENT_DATA_TOKEN |

SSH 只引用已有私钥的绝对路径，不收集私钥正文/密码。GitHub URL 不嵌入 token。私有 URL 不附加含凭据的查询参数。

## 员工使用

常驻 prompt 在实验资源有需求或认证失败时触发礼部，无需反复提示。当前进行中的回合不插入新指令；下一次自然工单边界加载最新规则。

```sh
paseo-team resolve --run YOUR_RUN --role resources
node ~/.paseo/teams/team/resources/cli.mjs check --run YOUR_RUN --id probe-api
node ~/.paseo/teams/team/resources/cli.mjs exec --run YOUR_RUN --id probe-api -- python3 experiment.py
```

实验程序从环境变量取值；凭据不经模型参数或命令参数传递。运行入口校验 run 与调用员工归属，不提供公开的“打印凭据”命令；捕获输出并遮盖原值及常见编码，单次最长 5 分钟、输出上限 1 MiB。程序仍必须禁止输出请求头/环境、不要把凭据写入产物；遮盖不能代替程序自身的保密规范。长期远程作业应由原有受控提交脚本提交后退出。

礼部只记录配置状态及有来源的观察，不自动联网检测或唤醒其他员工。真实 SSH/API/GitHub 操作沿用已有工单的授权、预算和远端权限；此入口不会额外授权 push、改服务器或实验。
