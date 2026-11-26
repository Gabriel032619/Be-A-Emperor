import type { PluginServerContext, PluginHookContext, PluginHookAgent } from "@getpaseo/plugin/server";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { Bootstrap, PROVIDER, stableUuid, type Profile, type Agent, type Deps, type State } from "./controller.ts";
import { MODE_POLICY } from "../shared/mode.ts";
import { isExecutionFailure, recoveryNotice } from "./recovery.ts";
import { contextPrompt } from "./context-prompt.ts";
type PaseoApi = PluginHookContext["paseo"];

export function contribute(server: PluginServerContext) {
  const home = process.env.PASEO_HOME || join(homedir(), ".paseo");
  const root = join(home, "teams", "team");
  const storeScript = join(root, "plugins", "team-direct-entry", "server", "store.py");
  let stopped = false;
  const warnings = new Set<string>();
  const controllers = new WeakMap<PaseoApi, Bootstrap>();
  const inFlight = new Map<string, Promise<unknown>>();

  function adopted(): Record<string, string> {
    try { return JSON.parse(readFileSync(join(root, "direct-entry-targets.json"), "utf8")).existingLeads ?? {}; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return {}; throw error; }
  }

  function store(action: string, payload: Record<string, unknown>): Promise<State> {
    return new Promise((resolve, reject) => {
      const env = { ...process.env };
      for (const key of ["PASEO_AGENT_ID", "PASEO_AGENT_CWD", "PASEO_WORKSPACE_ID"]) delete env[key];
      const child = execFile("__PYTHON_BIN__", [storeScript, root],
        { env, timeout: 15000, maxBuffer: 2 * 1024 * 1024 }, (error, stdout) => {
          if (error) return reject(new Error("bootstrap_store_failed"));
          try { resolve(JSON.parse(stdout) as State); } catch { reject(new Error("invalid_store_response")); }
        });
      child.stdin!.end(JSON.stringify({ action, payload }));
    });
  }
  function profiles() {
    const config = JSON.parse(readFileSync(join(home, "config.json"), "utf8"));
    const bindings = JSON.parse(readFileSync(join(root, "role-bindings.json"), "utf8"));
    const find = (role: string): Profile => {
      const id = bindings.roles[role].profileId;
      const p = config.daemon.agentProfiles.find((x: Profile) => x.id === id);
      if (!p) throw new Error("profile_missing");
      // Only copy launch parameters. Provider env, keys and unrelated profiles never enter a task.
      return Object.fromEntries(["id", "name", "provider", "model", "modeId", "thinkingOptionId", "featureValues"]
        .filter(k => p[k] !== undefined).map(k => [k, structuredClone(p[k])])) as Profile;
    };
    return { lead: find("lead"), coordinator: find("coordinator") };
  }
  function dependencies(paseo: PaseoApi): Deps {
    return {
      stopped: () => stopped,
      profiles: async () => profiles(), store,
      hasChildren: async id => (await paseo.agents.list({ filter: { labels: { "paseo.parent-agent-id": id } } })).entries.length > 0,
      agent: async id => {
        const ref = paseo.agents.ref(id);
        if (!await ref.refresh()) return null;
        const a = ref.current();
        if (!a) return null;
        return { id: a.id, cwd: a.cwd, provider: a.provider, workspaceId: a.workspaceId ?? null,
          labels: a.labels ?? {}, archivedAt: a.archivedAt, status: a.status } as Agent;
      },
      texts: async id => {
        const page = await paseo.agents.ref(id).timeline.refetch({ direction: "tail", limit: 120, projection: "projected" });
        return page.entries.map(x => x.item).filter(x => x.type === "user_message")
          .map(x => x.type === "user_message" ? x.text : "");
      },
      create: async (workspaceId, input) => {
        const child = await paseo.workspaces.ref(workspaceId).agents.create(input);
        const a = child.current();
        if (!a) throw new Error("creation_snapshot_missing");
        return { id: a.id, cwd: a.cwd, provider: a.provider, workspaceId: a.workspaceId ?? null,
          labels: a.labels ?? {}, archivedAt: a.archivedAt, status: a.status } as Agent;
      },
      send: async (id, text, messageId) => {
        await paseo.agents.ref(id).send(text, { messageId, activeTurnBehavior: "steer" });
      },
    };
  }
  async function activate(agent: PluginHookAgent, context: PluginHookContext, texts?: string[]) {
    if (stopped || context.signal.aborted || agent.parentAgentId ||
        (agent.provider !== PROVIDER && agent.provider !== "claude")) return;
    const allow = adopted();
    if (agent.provider !== PROVIDER && allow[agent.id] !== agent.cwd) return;
    if (inFlight.has(agent.id)) return inFlight.get(agent.id);
    let controller = controllers.get(context.paseo);
    if (!controller) { controller = new Bootstrap(dependencies(context.paseo), allow); controllers.set(context.paseo, controller); }
    const job = controller.ensure(agent, texts).catch(async () => {
      // Preserve all native permission decisions. Never approve a tool or launch a replacement.
      console.error("team-direct-entry: bootstrap_failed", { agentId: agent.id });
      if (stopped || context.signal.aborted) return;
      try { await store("phase", { agentId: agent.id, project: agent.cwd, workspaceId: agent.workspaceId,
        phase: "blocked", reason: "bootstrap_failed_requires_inspection" }); } catch { /* Initial state may be absent. */ }
      if (!warnings.has(agent.id)) {
        warnings.add(agent.id);
        await context.paseo.agents.ref(agent.id).send(
          "[团队自动入口] 自动绑定未完整完成。请检查本次 chat-" + agent.id +
          " 的 state.json 与插件日志；不得盲目重建协调员或把权限拒绝交给别的agent绕过。向用户报告实际阻塞。",
          { messageId: stableUuid("team-bootstrap-error:" + agent.id), activeTurnBehavior: "steer" });
      }
    }).finally(() => inFlight.delete(agent.id));
    inFlight.set(agent.id, job); return job;
  }
  async function relayCoordinator(agent: PluginHookAgent, context: PluginHookContext, key: string, summary: string, failed = false) {
    if (stopped || context.signal.aborted || !agent.parentAgentId || !agent.workspaceId) return;
    const payload = { agentId: agent.parentAgentId, project: agent.cwd, workspaceId: agent.workspaceId };
    const state = await store("get", payload);
    if (!state.exists || state.currentCoordinatorId !== agent.id || state.phase !== "dispatched") return;
    const claim = await store("notice", { ...payload, coordinatorId: agent.id, noticeKey: key });
    if (!claim.deliverNotice || stopped) return;
    await context.paseo.agents.ref(agent.parentAgentId).send(
      `[团队自动入口] ${state.coordinatorSubstitute === "brick" ? "砖（接替吏部）" : "GLM"} ${agent.id} 的已授权任务有更新，run=${state.runId}。${summary}\n` +
      (failed ? recoveryNotice(root) : "") +
      `先读最新岗位规则 ${root}/roles/lead.txt；实际协调员以 state.agents.coordinator.agentId 为准。` + contextPrompt(root, state.runId!) +
      `结合状态文件 ${state.stateFile} 和原始证据决定后续步骤；回合结束不等于任务验收通过。` +
      `如果当前协调员只交了计划、需要的 worker 尚未创建、也无权限或工具阻塞，请向该协调员发一次具体执行指令，不能继续等未派发任务的结果。` +
      `只推进原团队任务，不把后来的单人问题交给团队。验收完成后用 paseo-team decision 保存结论和真实证据并向用户交付，不发送纯确认或谢谢消息。`,
      { messageId: stableUuid("team-coordinator-notice:" + key), activeTurnBehavior: "steer" });
  }
  const removeBefore = server.before("agent.create", ({ request }) => {
    if (request.config.provider !== PROVIDER || request.config.internal) return;
    const role = readFileSync(join(root, "roles", "lead.txt"), "utf8");
    const protocol = readFileSync(join(root, "team.txt"), "utf8");
    const instructions = `\n[团队自动入口：按次选择]\n${MODE_POLICY}\n` +
      `只在本条以 /team、【团队】或【本次使用团队】开头时进入团队模式；/solo、【单人】、【本次仅丞相】和无标记的新提问均按单人处理。` +
      `单人模式可以自己解释、调研或完成用户授权的工程工作；不要套用团队模式的“丞相不承担业务代码”岗位限制。` +
      `以下共同规则与岗位分工仅用于明确选择团队的任务：\n${protocol}\n${role}\n` +
      `用户选择丞相 profile 本身不启用团队。首次明确选择团队后，插件才绑定当前会话并创建真实GLM子会话；` +
      `收到启动通知后读取其中的state.json，复用该协调员。不要运行start再创建第二位丞相或自行搭平面团队。` +
      `团队初始化期间只解释目标与计划，不自行写业务代码、读密钥、迁移凭据或探测实验API。` +
      `GLM收到用户原始目标后可以做只读调研和明确范围的派工；方案、架构和实验语义仍须由你决定。` +
      `只有后续也明确选择团队的需求，才通过现有Paseo工具发给state中当前的同一个GLM；子任务完成通知不等于新用户请求。` +
      `员工按岗位规则加载各自skill，具体模型与权限保持实时profile。权限拒绝不能通过换工具、换agent或自动批准绕过。` +
      `如果已有team.run标签，说明是专用CLI启动的run，插件不会再次绑定；按该run原有启动说明执行。\n${MODE_POLICY}`;
    return { ...request, config: { ...request.config,
      systemPrompt: (request.config.systemPrompt ?? "") + instructions } };
  });
  const removeStart = server.on("agent.turn_started", async (event, context) => { await activate(event.agent, context); });
  const removeEnd = server.on("agent.turn_ended", async (event, context) => {
    if (event.outcome.kind === "canceled") return; // A stop must not trigger a parent-driven automatic restart.
    if (event.agent.parentAgentId) {
      const messages = event.timeline.filter(x => x.type === "assistant_message").map(x => x.type === "assistant_message" ? x.text : "");
      const last = messages.at(-1) ?? "没有最终文本，请查看实际状态与证据。";
      const key = stableUuid(JSON.stringify([event.agent.id, event.turnId, event.outcome.kind, last]));
      await relayCoordinator(event.agent, context, key, `本回合状态：${event.outcome.kind}。最新汇报：\n${last.slice(-2200)}`,
        isExecutionFailure(event.outcome.kind, last));
      return;
    }
    if (event.outcome.kind !== "completed") return;
    await activate(event.agent, context, event.timeline.filter(x => x.type === "user_message")
      .map(x => x.type === "user_message" ? x.text : ""));
  });
  const removePermission = server.on("agent.permission_requested", async (event, context) => {
    await relayCoordinator(event.agent, context, stableUuid("permission:" + event.agent.id + ":" + event.request.id),
      "协调员正在等待用户处理权限请求；不得代用户审批，也不得通过换 agent 绕过。等待权限不代表 agent 故障。");
  });
  return () => { stopped = true; removeBefore(); removeStart(); removeEnd(); removePermission(); };
}
