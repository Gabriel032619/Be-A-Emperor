# 按岗位分配 skills

技能决定某类任务的方法，岗位决定权限与责任，模型决定能力和成本。不要让所有员工启动时读取全部 skills。

当前设计给画院分配科研绘图、给翰林院分配论文写作；来源为 [Imbad0202/academic-research-skills](https://github.com/Imbad0202/academic-research-skills)。本发布包不复制该仓库或其依赖。

安装方法：先查看上游当前目录、SKILL.md 和许可，再挑选实际所需的技能及其依赖，安装到本地团队技能目录，例如 `teams/team/skills/visual/` 和 `skills/writer/`。不要根据旧名称猜上游永远存在同一路径。

然后维护 `skill-bindings.json`，例如：

```json
{
  "roles": {
    "visual": {"skillFile": "/绝对路径/skills/visual/SKILL.md", "trigger": "科研图和机制图"},
    "writer": {"skillFile": "/绝对路径/skills/writer/SKILL.md", "trigger": "论文写作"}
  }
}
```

岗位 prompt 在匹配任务时读取自己的 skillFile。确认 harness 本身有读取权限和依赖工具，并安排一个小型验收：画院读合成数据生成可复现图，翰林院依据已核实短材料写一段有出处的正文。技能缺失、外部服务未配置或工具未执行时必须如实报告。

图像输入、代码绘图和 AI 图像生成是三种能力。科研技能的存在不代表 Kimi 能读任何格式的图，也不代表已开通图像生成后端。默认优先真实数据与可复现绘图程序。
