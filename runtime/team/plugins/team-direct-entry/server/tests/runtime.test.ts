import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginServerContext, PluginHookContext } from "@getpaseo/plugin/server";
import { contribute } from "../runtime.ts";
import { PROVIDER, PARENT_LABEL, type Agent, type Create } from "../controller.ts";

for (const legacy of [false, true]) test(`runtime hooks and real Python store integrate (${legacy ? "opted-in existing lead" : "new lead"})`, async () => {
  const base = mkdtempSync(join(tmpdir(), "paseo-team-runtime-"));
  const previous = process.env.PASEO_HOME;
  const home = join(base, "home"), root = join(home, "teams/team"), project = join(base, "project");
  process.env.PASEO_HOME = home;
  const on = new Map<string, Function>(), before = new Map<string, Function>();
  let cleanup: (() => void) | undefined;
  try {
    mkdirSync(join(root, "roles"), { recursive: true }); mkdirSync(project);
    mkdirSync(join(root, "plugins/team-direct-entry/server"), { recursive: true });
    copyFileSync(new URL("../store.py", import.meta.url), join(root, "plugins/team-direct-entry/server/store.py"));
    writeFileSync(join(root, "roles/lead.txt"), "丞相决策和验收。");
    writeFileSync(join(root, "roles/coordinator.txt"), "协调员按需派工，不审批权限。");
    writeFileSync(join(root, "team.txt"), "团队共同规则，最多两个 worker 并行。");
    const profiles = [{ id: "lead", name: "丞相", provider: PROVIDER },
      { id: "coordinator", name: "协调员", provider: "zcode", model: "user/glm", modeId: "build",
        thinkingOptionId: "max", featureValues: { auto_accept: false } }];
    writeFileSync(join(home, "config.json"), JSON.stringify({ daemon: { agentProfiles: profiles } }));
    writeFileSync(join(root, "role-bindings.json"), JSON.stringify({ roles: { lead: { profileId: "lead" }, coordinator: { profileId: "coordinator" } } }));
    const main: Agent = { id: "11111111-1111-4111-8111-111111111111", cwd: project,
      provider: legacy ? "claude" : PROVIDER, workspaceId: "wks1", labels: {}, status: "running" };
    if (legacy) writeFileSync(join(root, "direct-entry-targets.json"), JSON.stringify({ existingLeads: { [main.id]: project } }));
    const agents = new Map([[main.id, main]]), texts = new Map([[main.id, ["只做一次简短文献调研"]]]);
    const created: Create[] = [], sent: { id: string; text: string }[] = [];
    const ref = (id: string) => ({
      refresh: async () => agents.has(id) ? { agent: agents.get(id) } : null,
      current: () => agents.get(id) ?? null,
      timeline: { refetch: async () => ({ entries: (texts.get(id) ?? []).map(text => ({ item: { type: "user_message", text } })) }) },
      send: async (text: string, options: { activeTurnBehavior: string }) => {
        assert.equal(options.activeTurnBehavior, "steer"); sent.push({ id, text });
        texts.set(id, [...(texts.get(id) ?? []), text]);
      },
    });
    const paseo = {
      agents: { ref, list: async ({ filter }: { filter: { labels: Record<string, string> } }) => ({
        entries: [...agents.values()].filter(a => a.labels[PARENT_LABEL] === filter.labels[PARENT_LABEL]),
      }) },
      workspaces: { ref: (wid: string) => ({ agents: { create: async (input: Create) => {
        created.push(input); agents.set(input.agentId, { id: input.agentId, cwd: project,
          provider: "zcode", workspaceId: wid, labels: { ...input.labels, [PARENT_LABEL]: input.parent }, status: "idle" });
        return ref(input.agentId);
      } } }) },
    };
    const server = { on: (name: string, fn: Function) => { on.set(name, fn); return () => { on.delete(name); }; },
      before: (name: string, fn: Function) => { before.set(name, fn); return () => { before.delete(name); }; } } as unknown as PluginServerContext;
    cleanup = contribute(server);
    assert.equal(sent.length + created.length, 0, "installing must not replay any existing task");
    const config = { provider: PROVIDER, cwd: project, model: "chosen/claude", modeId: "auto", systemPrompt: "原始规则" };
    const transformed = await before.get("agent.create")!({ request: { config } });
    assert.match(transformed.config.systemPrompt, /原始规则/);
    assert.match(transformed.config.systemPrompt, /团队自动入口/);
    assert.equal(transformed.config.model, config.model);
    assert.equal(await before.get("agent.create")!({ request: { config: { ...config, provider: "claude" } } }), undefined);
    const event = { agent: { ...main, parentAgentId: null, title: "丞相" }, turnId: "t1" };
    const context = { paseo, signal: new AbortController().signal } as unknown as PluginHookContext;
    await on.get("agent.turn_started")!(event, context);
    assert.equal(created.length + sent.length, 0, "ordinary messages are solo by default");
    assert.equal(existsSync(join(root, "runs")), false);
    texts.set(main.id, ["先前单人问题", "/team 只做一次简短文献调研"]);
    await Promise.all(Array.from({ length: 10 }, () => on.get("agent.turn_started")!(event, context)));
    const statePath = join(root, "runs", "chat-" + main.id, "state.json");
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    assert.equal(state.autoEntry.phase, "dispatched");
    assert.equal(state.agents.coordinator.parentAgentId, main.id);
    assert.equal(created.length, 1); assert.equal(sent.length, 2);
    assert.equal(created[0]!.config.provider, "zcode/user/glm");
    assert.deepEqual(created[0]!.config.featureValues, { auto_accept: false });
    const card = JSON.parse(readFileSync(join(root, "runs", "chat-" + main.id, "task-cards/bootstrap.json"), "utf8"));
    assert.equal(card.goal, "只做一次简短文献调研");
    if (legacy) assert.match(card.scope.join("\n"), /保持blocked/);
    texts.set(main.id, ["/team 只做一次简短文献调研", "/solo 这次仅解释术语"]);
    await on.get("agent.turn_started")!(event, context);
    assert.equal(created.length, 1); assert.equal(sent.length, 2);
    cleanup(); cleanup = contribute(server);
    await on.get("agent.turn_ended")!({ ...event, outcome: { kind: "completed" }, timeline: [] }, context);
    assert.equal(created.length, 1); assert.equal(sent.length, 2, "reload and later turns must not repeat dispatch");
    const child = agents.get(created[0]!.agentId)!;
    const ended = { agent: { ...child, parentAgentId: main.id, title: "GLM" }, turnId: "coor-t1",
      outcome: { kind: "completed" }, timeline: [{ type: "assistant_message", text: "任务核验完成，证据在 artifacts。" }] };
    await on.get("agent.turn_ended")!({ ...ended, outcome: { kind: "canceled", reason: "user_stop" } }, context);
    assert.equal(sent.length, 2, "a user stop must not wake the parent into an automatic restart");
    await on.get("agent.turn_ended")!(ended, context);
    assert.equal(sent.length, 3); assert.equal(sent[2]!.id, main.id);
    assert.match(sent[2]!.text, /任务核验完成/);
    await on.get("agent.turn_ended")!(ended, context);
    assert.equal(sent.length, 3, "duplicate completion events must not notify again");

    const failure = { ...ended, turnId: "failure-1", timeline: [{type: "assistant_message",
      text: "[请求失败：provider_not_configured Provider authentication failed. (Turn execution failed)。会话仍可用，请重新发送消息重试。]"}] };
    await on.get("agent.turn_ended")!(failure, context);
    assert.equal(sent.length, 4);
    assert.match(sent.at(-1)!.text, /执行故障分诊/);
    assert.match(sent.at(-1)!.text, /必须进入砖接替检查/);
    assert.match(sent.at(-1)!.text, /真实权限等待仍等待用户/);
    await on.get("agent.turn_ended")!(failure, context);
    assert.equal(sent.length, 4, "failure notification is also deduplicated");
    await on.get("agent.permission_requested")!({agent: ended.agent, request: {id: "permission-1"}}, context);
    assert.equal(sent.length, 5);
    assert.doesNotMatch(sent.at(-1)!.text, /执行故障分诊/);
    assert.match(sent.at(-1)!.text, /不得代用户审批/);
    assert.equal(created.length, 1, "the callback never creates a replacement without the parent handoff");

    // A real takeover leaves bootstrap identity unchanged. Relay must follow the
    // current logical role and must ignore late completion from its former owner.
    const taken = JSON.parse(readFileSync(statePath, "utf8"));
    const brickId = "33333333-3333-4333-8333-333333333333";
    taken.agents.coordinator = {agentId: brickId, parentAgentId: main.id, substitute: "brick"};
    writeFileSync(statePath, JSON.stringify(taken));
    cleanup(); cleanup = contribute(server);
    assert.equal(sent.length, 5, "hot reload never replays old faults");
    await on.get("agent.turn_ended")!({...ended, turnId: "old-late"}, context);
    assert.equal(sent.length, 5, "superseded GLM cannot drive the project");
    const brickEnded = {...ended, turnId: "brick-1", agent: {...ended.agent, id: brickId, provider: "kimi"}};
    await on.get("agent.turn_ended")!(brickEnded, context);
    assert.equal(sent.length, 6);
    assert.equal(sent.at(-1)!.id, main.id);
    assert.match(sent.at(-1)!.text, /砖（接替吏部）/);
    await on.get("agent.turn_ended")!(brickEnded, context);
    assert.equal(sent.length, 6, "replacement completion is delivered only once");
    assert.equal(JSON.parse(readFileSync(statePath, "utf8")).autoEntry.coordinatorId, child.id,
      "bootstrap provenance must be preserved");
    cleanup(); cleanup = undefined;
    assert.equal(on.size + before.size, 0);
  } finally {
    cleanup?.();
    if (previous === undefined) delete process.env.PASEO_HOME; else process.env.PASEO_HOME = previous;
    rmSync(base, { recursive: true, force: true });
  }
});
