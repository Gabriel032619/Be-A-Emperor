# 来源与发布边界

本仓库由作者的本地 Paseo 团队系统整理，保留架构、实现、协议和通用测试。安装模板重新参数化了机器路径与模型配置，移除了私人项目目标、运行 ID、历史记录、账号凭据和渠道域名。

核心依赖：

- [Paseo](https://github.com/getpaseo/paseo)：agent、workspace、原生父子关系、插件与 SDK；本版本按 0.11.2 接口整理。
- Claude Code、Codex、Kimi Code、ZCode、Antigravity：由用户分别安装和认证；本仓库不重新分发它们的程序。
- `@deepseek-ai/dsh@0.2.2-rc.5`、`zcode-acp-server@0.93.1`：通过 npm 安装，受各自许可证和服务条件约束。
- [paseo-profiles](https://github.com/zeeq-ai/paseo-profiles)：前期团队角色组织的参考。此项目的绑定、维护、看板和监督实现位于本仓库。
- [academic-research-skills](https://github.com/Imbad0202/academic-research-skills)：可选科研绘图和论文写作技能来源；未打包其文件。

公开模板不承诺任何特定模型账号有权限、任何网关有额度接口，或一个 API URL 同时支持所有厂商协议。仓库未添加第三方代码的授权声明；使用和再分发第三方组件前应查看其原始许可。
