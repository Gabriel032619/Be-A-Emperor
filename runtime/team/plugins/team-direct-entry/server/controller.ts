import { createHash } from "node:crypto";
import { parseRequest, MODE_POLICY } from "../shared/mode.ts";

export const PROVIDER = "team-lead-auto";
export const PARENT_LABEL = "paseo.parent-agent-id";
export type Profile = {
  id: string; name: string; provider: string; model?: string; modeId?: string;
  thinkingOptionId?: string; featureValues?: Record<string, unknown>;
};
export type Agent = {
  id: string; workspaceId: string | null; cwd: string; provider: string;
  labels: Record<string, string>; archivedAt?: string | null; status?: string;
};
export type EventAgent = Pick<Agent, "id" | "workspaceId" | "cwd" | "provider"> & {
  parentAgentId: string | null;
};
export type SessionConfig = {
  provider: string; modeId?: string; thinkingOptionId?: string;
  featureValues?: Record<string, unknown>; systemPrompt?: string;
};
export type Create = {
  agentId: string; idempotencyKey: string; parent: string; title: string;
  config: SessionConfig; labels: Record<string, string>;
};
export type State = {
  exists: boolean; runId?: string; phase?: string; coordinatorId?: string;
  create?: Create; prompt?: string; marker?: string; stateFile?: string;
  teamFile?: string; leadRoleFile?: string;
  deliverNotice?: boolean;
  currentCoordinatorId?: string;
  coordinatorSubstitute?: string;
};
export type Deps = {
  agent(id: string): Promise<Agent | null>;
  texts(id: string): Promise<string[]>;
  hasChildren(id: string): Promise<boolean>;
  profiles(): Promise<{ lead: Profile; coordinator: Profile }>;
  store(action: string, payload: Record<string, unknown>): Promise<State>;
  create(workspaceId: string, input: Create): Promise<Agent>;
  send(id: string, text: string, messageId: string): Promise<void>;
  stopped(): boolean;
};

export function stableUuid(input: string): string {
  const b = Buffer.from(createHash("sha256").update(input).digest().subarray(0, 16));
  b[6] = (b[6]! & 15) | 80; b[8] = (b[8]! & 63) | 128;
  const s = b.toString("hex");
  return `${s.slice(0,8)}-${s.slice(8,12)}-${s.slice(12,16)}-${s.slice(16,20)}-${s.slice(20)}`;
}

export function materialize(profile: Profile): SessionConfig {
  const config: SessionConfig = {
    provider: profile.provider + (profile.model ? "/" + profile.model : ""),
  };
  for (const k of ["modeId", "thinkingOptionId", "featureValues"] as const) {
    if (profile[k] !== undefined) Object.assign(config, { [k]: structuredClone(profile[k]) });
  }
  return config;
}

export class Bootstrap {
  private readonly deps: Deps;
  private readonly adopted: Record<string, string>;
  private readonly active = new Map<string, Promise<string>>();
  constructor(deps: Deps, adopted: Record<string, string> = {}) { this.deps = deps; this.adopted = adopted; }

  private accepts(a: { id: string; provider: string; cwd: string }) {
    return a.provider === PROVIDER || (a.provider === "claude" && this.adopted[a.id] === a.cwd);
  }

  ensure(event: EventAgent, knownTexts?: string[]): Promise<string> {
    if (!this.accepts(event) || event.parentAgentId) return Promise.resolve("ignored");
    const existing = this.active.get(event.id);
    if (existing) return existing;
    const p = this.run(event, knownTexts).finally(() => this.active.delete(event.id));
    this.active.set(event.id, p); return p;
  }

  private alive() {
    if (this.deps.stopped()) throw new Error("plugin_stopped");
  }
  private verify(parent: Agent, child: Agent, state: State) {
    if (child.id !== state.coordinatorId || child.labels[PARENT_LABEL] !== parent.id ||
        child.cwd !== parent.cwd || child.workspaceId !== parent.workspaceId || child.archivedAt ||
        child.provider !== state.create?.config.provider.split("/")[0]) {
      throw new Error("coordinator_identity_mismatch");
    }
  }
  private async run(event: EventAgent, knownTexts?: string[]): Promise<string> {
    this.alive();
    const parent = await this.deps.agent(event.id);
    if (!parent || parent.archivedAt || !this.accepts(parent) ||
        parent.labels[PARENT_LABEL] || parent.labels["team.run"]) return "ignored";
    if (!parent.workspaceId || parent.cwd !== event.cwd) throw new Error("workspace_missing_or_changed");
    const texts = knownTexts ?? await this.deps.texts(parent.id);
    const requests = texts.filter(t => t.trim() && !t.trimStart().startsWith("[团队自动入口]"));
    if (!requests.length) return "waiting_for_first_message";
    // Examine only this message. A previous /team must never arm later ordinary questions.
    const request = parseRequest(requests[requests.length - 1]!);
    if (request.mode !== "team") return "solo";
    if (!request.task) return "empty_team_request";
    const context = { agentId: parent.id, project: parent.cwd, workspaceId: parent.workspaceId };
    let state = await this.deps.store("get", context);
    if (state.phase === "dispatched" || state.phase === "blocked" || state.phase === "unknown") {
      return state.phase; // No turn-end loop, hidden retry, or replay of an existing task.
    }
    if (!state.exists) {
      const goal = request.task;
      if (await this.deps.hasChildren(parent.id)) throw new Error("unmanaged_children_require_inspection");
      const profiles = await this.deps.profiles();
      if (profiles.lead.provider !== PROVIDER) return "disabled_by_profile";
      if (profiles.coordinator.provider === PROVIDER) throw new Error("recursive_coordinator_profile");
      const coordinatorId = stableUuid("team-coordinator:" + parent.id);
      const runId = "chat-" + parent.id;
      const create: Create = {
        agentId: coordinatorId, idempotencyKey: "team-direct:" + parent.id,
        parent: parent.id, title: profiles.coordinator.name + " · " + runId,
        config: materialize(profiles.coordinator),
        labels: { "team.run": runId, "team.role": "coordinator", "team.task": "bootstrap" },
      };
      this.alive();
      state = await this.deps.store("init", { ...context, goal, profiles, coordinatorId, create,
        adopted: parent.provider !== PROVIDER, leadActual: parent });
    }
    if (!state.create || !state.coordinatorId || !state.prompt || !state.marker) {
      throw new Error("incomplete_bootstrap_record");
    }
    this.alive();
    let child = await this.deps.agent(state.coordinatorId);
    if (!child) {
      if (state.phase !== "prepared" && state.phase !== "creating") {
        await this.deps.store("phase", { ...context, phase: "blocked", reason: "coordinator_missing" });
        return "blocked";
      }
      await this.deps.store("phase", { ...context, phase: "creating" });
      // Frozen identity/config and native idempotency key survive a lost creation response.
      this.alive();
      child = await this.deps.create(parent.workspaceId, state.create);
    }
    this.verify(parent, child, state);
    this.alive();
    state = await this.deps.store("bind", { ...context, child });
    if (state.phase === "sending") {
      const observed = (await this.deps.texts(child.id)).some(t => t.includes(state.marker!));
      if (!observed) {
        await this.deps.store("phase", { ...context, phase: "unknown", reason: "delivery_not_observed" });
        return "unknown"; // Do not resend an uncertain side-effecting task.
      }
    } else {
      if (child.status && child.status !== "idle") throw new Error("coordinator_not_idle_before_first_dispatch");
      await this.deps.store("phase", { ...context, phase: "sending" });
      this.alive();
      await this.deps.send(child.id, state.prompt!, stableUuid("team-initial-message:" + parent.id));
    }
    await this.deps.store("phase", { ...context, phase: "dispatched" });
    this.alive();
    // A single non-interrupting steering notice gives the lead the concrete live IDs.
    await this.deps.send(parent.id,
      `[团队自动入口] 已绑定 run=${state.runId}。GLM=${state.coordinatorId}，真实父会话是你。` +
      `状态文件：${state.stateFile}。协调员已收到用户目标；你负责方案、关键决定与验收，` +
      (state.teamFile ? `同时读取共同规则 ${state.teamFile} 和你的岗位规则 ${state.leadRoleFile}。本次已由对话入口激活。` : "") +
      `通过现有 Paseo 工具联系这个 GLM，不要再创建协调员。先读取状态，审查其计划；` +
      `后续用原生 send_agent_prompt 发执行合同并启用 notifyOnFinish，沿用当前权限模式。` +
      `后续明确选择团队的提问沿用本 run 和同一协调员；普通提问不转发。${MODE_POLICY}回复通知不等于新增用户任务。`,
      stableUuid("team-bootstrap-notice:" + parent.id));
    return "dispatched";
  }
}
