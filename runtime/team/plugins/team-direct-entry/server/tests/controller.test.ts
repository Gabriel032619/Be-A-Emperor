import { test } from "node:test";
import assert from "node:assert/strict";
import { Bootstrap, PROVIDER, PARENT_LABEL, type Agent, type State, type Deps, type Create } from "../controller.ts";

function fixture() {
  const parent: Agent = { id: "11111111-1111-4111-8111-111111111111", cwd: "/project", workspaceId: "wks1", provider: PROVIDER, labels: {}, status: "running" };
  const event = { ...parent, parentAgentId: null };
  const agents = new Map<string, Agent>([[parent.id, parent]]);
  const texts = new Map<string, string[]>([[parent.id, ["/team 实现加法函数并测试"]]]);
  let state: State = { exists: false };
  const created: Create[] = [], sent: { id: string; text: string }[] = [];
  const profile = { id: "team-coordinator", name: "用户自定义协调员", provider: "zcode", model: "custom/glm-user-choice", modeId: "build", thinkingOptionId: "max", featureValues: { auto_accept: false, custom: "keep" } };
  let lostCreate = false, lostSend: "none" | "accepted" | "unaccepted" = "none", stopped = false;
  const deps: Deps = {
    stopped: () => stopped,
    agent: async id => agents.get(id) ?? null,
    texts: async id => texts.get(id) ?? [],
    hasChildren: async id => [...agents.values()].some(a => a.labels[PARENT_LABEL] === id),
    profiles: async () => ({ lead: { id: "team-lead", name: "丞相", provider: PROVIDER }, coordinator: profile }),
    store: async (action, x) => {
      if (action === "init" && !state.exists) state = {
        exists: true, runId: "chat-" + parent.id, phase: "prepared", coordinatorId: String(x.coordinatorId),
        create: structuredClone(x.create) as Create, prompt: "[bootstrap-marker] " + String(x.goal),
        marker: "[bootstrap-marker]", stateFile: "/state.json",
      };
      if (action === "phase") state.phase = String(x.phase);
      return structuredClone(state);
    },
    create: async (wid, x) => {
      assert.equal(wid, parent.workspaceId); created.push(structuredClone(x));
      const a: Agent = { id: x.agentId, cwd: parent.cwd, workspaceId: wid,
        provider: "zcode", labels: { ...x.labels, [PARENT_LABEL]: x.parent }, status: "idle" };
      agents.set(a.id, a);
      if (lostCreate) { lostCreate = false; throw Error("lost creation response"); }
      return a;
    },
    send: async (id, text) => {
      if (id !== parent.id && lostSend === "unaccepted") { lostSend = "none"; throw Error("send failed"); }
      sent.push({ id, text }); texts.set(id, [...(texts.get(id) ?? []), text]);
      if (id !== parent.id && lostSend === "accepted") { lostSend = "none"; throw Error("ack lost"); }
    },
  };
  return { parent, event, agents, texts, profile, deps, created, sent,
    state: () => state, setLostCreate: () => { lostCreate = true; },
    setLostSend: (mode: "accepted" | "unaccepted") => { lostSend = mode; }, stop: () => { stopped = true; } };
}

test("explicit team question binds one true child and preserves exact profile settings", async () => {
  const f = fixture(); assert.equal(await new Bootstrap(f.deps).ensure(f.event), "dispatched");
  assert.equal(f.created.length, 1); assert.equal(f.created[0]!.parent, f.parent.id);
  assert.equal(f.created[0]!.config.provider, "zcode/custom/glm-user-choice");
  assert.deepEqual(f.created[0]!.config.featureValues, f.profile.featureValues);
  assert.equal(f.created[0]!.config.thinkingOptionId, "max");
  assert.equal(f.created[0]!.config.modeId, "build");
  assert.equal(f.sent.filter(x => x.id !== f.parent.id).length, 1);
});
test("concurrent lifecycle events and restart cannot duplicate coordinator or task delivery", async () => {
  const f = fixture(), c = new Bootstrap(f.deps);
  await Promise.all(Array.from({ length: 20 }, () => c.ensure(f.event)));
  await new Bootstrap(f.deps).ensure(f.event, ["[团队自动入口] notice", "继续"]);
  assert.equal(f.created.length, 1); assert.equal(f.sent.length, 2);
});
test("native creation response lost: recover existing child without a second create", async () => {
  const f = fixture(); f.setLostCreate();
  await assert.rejects(new Bootstrap(f.deps).ensure(f.event));
  assert.equal(f.state().phase, "creating");
  await new Bootstrap(f.deps).ensure(f.event);
  assert.equal(f.created.length, 1); assert.equal(f.sent.length, 2);
});
test("accepted task with lost ACK is observed, not sent again", async () => {
  const f = fixture(); f.setLostSend("accepted");
  await assert.rejects(new Bootstrap(f.deps).ensure(f.event));
  assert.equal(f.state().phase, "sending");
  await new Bootstrap(f.deps).ensure(f.event);
  assert.equal(f.sent.filter(x => x.id !== f.parent.id).length, 1);
});
test("unobservable delivery becomes unknown and is never silently retried", async () => {
  const f = fixture(); f.setLostSend("unaccepted");
  await assert.rejects(new Bootstrap(f.deps).ensure(f.event));
  assert.equal(await new Bootstrap(f.deps).ensure(f.event), "unknown");
  assert.equal(await new Bootstrap(f.deps).ensure(f.event), "unknown");
  assert.equal(f.sent.length, 0); assert.equal(f.created.length, 1);
});
test("wrong native parent fails before task dispatch", async () => {
  const f = fixture(), create = f.deps.create;
  f.deps.create = async (w, c) => ({ ...await create(w, c), labels: { [PARENT_LABEL]: "wrong" } });
  await assert.rejects(new Bootstrap(f.deps).ensure(f.event), /identity_mismatch/);
  assert.equal(f.sent.length, 0);
});
test("existing CLI runs, ordinary Claude, child agents and archived leads are untouched", async () => {
  const f = fixture(), c = new Bootstrap(f.deps);
  assert.equal(await c.ensure({ ...f.event, provider: "claude" }), "ignored");
  assert.equal(await c.ensure({ ...f.event, parentAgentId: "someone" }), "ignored");
  f.parent.labels["team.run"] = "existing-run";
  assert.equal(await c.ensure(f.event), "ignored");
  delete f.parent.labels["team.run"]; f.parent.archivedAt = "2026-11-25";
  assert.equal(await c.ensure(f.event), "ignored");
  assert.equal(f.created.length, 0); assert.equal(f.state().exists, false);
});
test("history race waits for a genuine first message and then uses turn-ended history", async () => {
  const f = fixture(), c = new Bootstrap(f.deps); f.texts.set(f.parent.id, []);
  assert.equal(await c.ensure(f.event), "waiting_for_first_message");
  assert.equal(f.state().exists, false);
  assert.equal(await c.ensure(f.event, ["/team 完成一个小任务"]), "dispatched");
});
test("latest model choice is read at first dispatch; existing frozen launch is not rewritten", async () => {
  const f = fixture(); f.profile.model = "another/chosen-model";
  await new Bootstrap(f.deps).ensure(f.event);
  assert.equal(f.created[0]!.config.provider, "zcode/another/chosen-model");
  f.profile.model = "later/change"; await new Bootstrap(f.deps).ensure(f.event);
  assert.equal(f.created.length, 1);
});
test("shutdown and recursive profile fail closed without spawning", async () => {
  const f = fixture(); f.stop(); await assert.rejects(new Bootstrap(f.deps).ensure(f.event), /stopped/);
  const g = fixture(); g.profile.provider = PROVIDER;
  await assert.rejects(new Bootstrap(g.deps).ensure(g.event), /recursive/);
  assert.equal(f.created.length + g.created.length, 0);
});
test("existing lead requires explicit ID and workspace opt-in; activation does not replay on later turns", async () => {
  const f = fixture(); f.parent.provider = "claude"; f.event.provider = "claude";
  assert.equal(await new Bootstrap(f.deps).ensure(f.event), "ignored");
  assert.equal(await new Bootstrap(f.deps, { [f.parent.id]: "/wrong" }).ensure(f.event), "ignored");
  const c = new Bootstrap(f.deps, { [f.parent.id]: f.parent.cwd });
  assert.equal(await c.ensure(f.event), "dispatched");
  await c.ensure(f.event); assert.equal(f.created.length, 1);
});
test("unmanaged children prevent a duplicate team and latest user scope reaches the coordinator", async () => {
  const f = fixture(); f.deps.hasChildren = async () => true;
  await assert.rejects(new Bootstrap(f.deps).ensure(f.event), /unmanaged_children/);
  assert.equal(f.created.length, 0);
  const g = fixture(); g.texts.set(g.parent.id, ["原始单人问题", "/team 最新要求只调研"]);
  await new Bootstrap(g.deps).ensure(g.event);
  assert.doesNotMatch(g.sent[0]!.text, /原始单人问题/); assert.match(g.sent[0]!.text, /最新要求只调研/);
});
test("ordinary and explicit solo questions never initialize a team, including after an old team request", async () => {
  for (const latest of ["团队应该怎么分工？", "/solo 帮我解释这个概念", "【单人】继续解释", "这段引用里写了 /team 不应触发"]) {
    const f = fixture(); f.texts.set(f.parent.id, ["/team 旧请求", latest]);
    assert.equal(await new Bootstrap(f.deps).ensure(f.event), "solo");
    assert.equal(f.created.length + f.sent.length, 0); assert.equal(f.state().exists, false);
  }
});
test("team then solo then team reuses one coordinator without forwarding the solo question", async () => {
  const f = fixture(), c = new Bootstrap(f.deps);
  await c.ensure(f.event);
  f.texts.set(f.parent.id, ["/team 旧请求", "现在单独解释一下"]);
  assert.equal(await c.ensure(f.event), "solo"); assert.equal(f.sent.length, 2);
  f.texts.set(f.parent.id, ["现在单独解释一下", "/team 下一项任务"]);
  assert.equal(await c.ensure(f.event), "dispatched");
  assert.equal(f.created.length, 1); assert.equal(f.sent.length, 2);
});
test("an empty team command cannot create a coordinator", async () => {
  const f = fixture(); f.texts.set(f.parent.id, ["/team"]);
  assert.equal(await new Bootstrap(f.deps).ensure(f.event), "empty_team_request");
  assert.equal(f.created.length, 0);
});
