# 安装

## 支持范围与准备

整理版本针对 **macOS + Paseo 0.11.2 + Node.js 24/26 + Python 3.10+**。Paseo 0.12 及之后尚未迁移；Linux 没有进行完整桌面验收，Windows 的路径、锁及进程管理未适配。

准备好 Claude Code、Codex、Kimi Code、ZCode 桌面程序和兼容此桥接器的 Antigravity CLI。每个 harness 应先能独立工作。Codex 使用你自己的登录账号；其余渠道须支持相应厂商协议。一个 URL/key 不代表网关一定支持所有模型。

这里的 Antigravity 适配器使用 `acp --gemini-dir --app-data-dir` 参数；它不是任意版本 `agy` 的通用适配器。运行你本机 CLI 的 `--help` 核对参数，不匹配时先调整 `runtime/integrations/antigravity/launch.mjs`。不要只根据程序名称判断兼容。

Paseo 插件是受信任的本地代码，具有当前用户的文件和进程权限；本项目的只读岗位工具限制不等于操作系统沙箱。先审阅源码，再启用插件。见 [Paseo 插件说明](https://paseo.sh/docs/plugins)。

## 1. 下载与填写模型

```bash
git clone https://github.com/Gabriel032619/Be-A-Emperor.git
cd Be-A-Emperor
mkdir -p .local
cp examples/models.example.json .local/models.json
```

编辑 `.local/models.json`，填写六个家族在你账号或网关上**确实可用**的模型 ID。填原始模型 ID；安装器会为 DeepSeek、Kimi 和 ZCode 转成它们的 Paseo 标识。不要把 key 写入该文件。

## 2. 预览，不修改配置

```bash
python3 scripts/install.py --models .local/models.json
```

默认只输出目标目录、岗位和插件列表，不下载依赖、不修改 daemon、不创建员工。

安装器通常能从 `paseo` 可执行文件发现 npm CLI 的目录。不能发现时传：

```bash
python3 scripts/install.py --models .local/models.json \
  --cli-root "$(npm root -g)/@getpaseo/cli"
```

可用 `--kimi-bin`、`--kimi-config`、`--antigravity-bin`、`--zcode-bin`、`--zcode-builtin`、`--node-bin` 指定本机路径。`--kimi-config` 必须是 Kimi 本身实际读取的配置文件；它只告诉团队配置页该修改哪个文件，不改变 Kimi 的原生配置搜索规则。

## 3. 安装文件与合并配置

先在 Paseo 开启插件。然后执行：

```bash
python3 scripts/install.py --models .local/models.json \
  --api-url https://YOUR-GATEWAY.example/v1 --apply
```

如果尚未开启插件，在审阅信任边界后显式加 `--enable-plugins`。已有 `kimi`、`zcode`、`deepseek` provider 想保持原样时加 `--reuse-existing-providers`；这会保留其传输实现，后续团队 URL/key 是否生效取决于该实现是否接受团队环境变量。

安装器会：

- 向 `~/.paseo/teams/team` 写入渲染后的程序、14 个岗位 prompt 和空运行目录。
- 添加岗位 profiles 和 provider aliases，保留无关配置，备份原 `config.json`。
- 生成空 key 的 `~/.paseo/shared-api.json`，若该文件已存在则保留。
- 将 `paseo-team` 放在 `~/.paseo/bin`。

**已有 `teams/team` 时会拒绝覆盖。** 升级应先用 `--render-only --home /一个新的临时目录` 生成，再审查差异；不要把空 registry、配置或目录覆盖到运行中的团队。

## 4. 安装桥接依赖与凭据

```bash
npm install --prefix "$HOME/.paseo/integrations/deepseek-harness"
npm install --prefix "$HOME/.paseo/integrations/zcode-acp"
```

依赖版本分别固定为 `@deepseek-ai/dsh@0.2.2-rc.5`、`zcode-acp-server@0.93.1`。本仓库不携带第三方二进制或 `node_modules`。

只在本机编辑 `~/.paseo/shared-api.json` 的 `apiBaseUrl`、`baseUrl` 和 `apiKey`。也可安装时通过环境变量 `BE_SHARED_API_KEY` 注入；不要在 Git 跟踪文件或命令参数里放 key。文件权限保持 `0600`。

Kimi 需要在其原生配置中设置同一网关并登记 `proxy/你的模型ID`，其 provider 名为 `proxy`。最小结构如下（合并现有配置，不覆盖其他账号）：

```toml
[providers.proxy]
type = "openai"
base_url = "https://YOUR-GATEWAY.example/v1"
api_key = "仅在本机填写"

[models."proxy/YOUR_KIMI_MODEL_ID"]
provider = "proxy"
model = "YOUR_KIMI_MODEL_ID"
max_context_size = 131072
capabilities = ["tool_use"]
```

上下文窗口必须填服务实际支持值；只有模型和网关都实测支持图片时才增加对应图像能力。Kimi CLI 格式以你的安装版本为准；运行 `kimi doctor` 验证。

Claude 的团队连接由启动 hook 注入，Codex 保持账号登录。ZCode 与 DeepSeek 使用仓库桥接器。Antigravity 还需指定兼容 CLI 文件路径，Gemini 网关需支持该 CLI 使用的协议。

## 5. 加载插件

```bash
paseo reload --json
for plugin in team-direct-entry team-dashboard team-history team-watchdog team-treasury team-review; do
  paseo plugin install "$HOME/.paseo/teams/team/plugins/$plugin"
done
paseo plugin ls
```

六个插件应为 `running`。这是配置和插件热加载，不要求重启 daemon。若你用了非默认 `--home`，为每条 Paseo 命令都加相同的 `--home`。

如果提示缺模型、无权限、渠道不可用，先在 Paseo 独立测试相应 provider/profile；不要让砖绕过权限问题。

## 6. 首次验收

在目标项目选择“丞相” profile，新建对话，发送 [只读演练](../examples/first-task.txt)。检查真实吏部已创建、史官/东厂属于同一 run、项目看板入口和部门侧栏已出现。手动把一个单人问题写成 `/solo`，应不新派团队任务。

重新查询绑定：

```bash
node "$HOME/.paseo/teams/team/services/cli.mjs" resolve --run YOUR_RUN_ID --role historian
node "$HOME/.paseo/teams/team/history/cli.mjs" restore --run YOUR_RUN_ID
```

未绑定时由本 run 丞相或本地维护者运行 `services/cli.mjs ensure --run YOUR_RUN_ID`。它只创建空闲史官和东厂；用户目标、预算及实验授权不会因此改变。
