import type { PluginClientContext } from "@getpaseo/plugin/client";
import { formatRequest } from "../shared/mode.ts";

export function contribute(client: PluginClientContext) {
  const removers = (["team", "solo"] as const).map(mode => client.addSlashCommand({
    name: mode,
    description: mode === "team" ? "本次使用团队：丞相决策、协调员按需派工" : "本次仅丞相处理，不派给团队",
    argumentHint: "本次问题或任务",
    context: "agent",
    async onSubmit({ args, agent, paseo }) {
      await paseo.agents.ref(agent.id).send(formatRequest(mode, args), { activeTurnBehavior: "steer" });
    },
  }));
  return () => { for (const remove of removers) remove(); };
}
