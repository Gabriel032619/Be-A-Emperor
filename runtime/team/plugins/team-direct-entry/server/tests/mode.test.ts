import { test } from "node:test";
import assert from "node:assert/strict";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { parseRequest, formatRequest } from "../../shared/mode.ts";
import { contribute } from "../../client/commands.ts";

test("choices are anchored, explicit and independent per message", () => {
  for (const text of ["团队", "请解释 /team 的用途", "```\n/team 引用\n```", "/teammate 内容", "/solo /team 引用"]) {
    assert.equal(parseRequest(text).mode, "solo");
  }
  assert.deepEqual(parseRequest("  /team 调研\n并核验"), { mode: "team", task: "调研\n并核验" });
  assert.deepEqual(parseRequest("【团队】比较两种方案"), { mode: "team", task: "比较两种方案" });
  assert.deepEqual(parseRequest("【单人】解释术语"), { mode: "solo", task: "解释术语" });
});
test("formatted command preserves full task but grants only one-question scope", () => {
  for (const mode of ["team", "solo"] as const) {
    const task = "第一段\n\n用户需求：\n仍属于用户输入";
    const text = formatRequest(mode, task);
    assert.deepEqual(parseRequest(text), { mode, task });
    assert.match(text, /每条新用户提问独立选择模式/);
    assert.throws(() => formatRequest(mode, "  "), /填写/);
  }
});
test("client slash commands send exactly one scoped question, reject empty input, and clean up", async () => {
  const commands = new Map<string, any>();
  const cleanup = contribute({ addSlashCommand: (c: any) => { commands.set(c.name, c); return () => commands.delete(c.name); } } as unknown as PluginClientContext);
  const sent: { id: string; text: string }[] = [];
  const context = { agent: { id: "main" }, paseo: { agents: { ref: (id: string) => ({ send: async (text: string, opt: any) => {
    assert.equal(opt.activeTurnBehavior, "steer"); sent.push({ id, text });
  } }) } } };
  await commands.get("team").onSubmit({ ...context, args: "共同核验" });
  await commands.get("solo").onSubmit({ ...context, args: "独自解释" });
  await assert.rejects(commands.get("team").onSubmit({ ...context, args: " " }), /填写/);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map(x => parseRequest(x.text)), [{ mode: "team", task: "共同核验" }, { mode: "solo", task: "独自解释" }]);
  cleanup(); assert.equal(commands.size, 0);
});
