export type Mode = "team" | "solo";
export const MODE_POLICY = "每条新用户提问独立选择模式，默认单人；一次团队请求不授权把后续普通提问也派给团队。单人时由丞相自己处理本条，不创建子 agent，也不向已有团队转发本条。团队时只按需调人，不要求所有岗位出场。已获授权的旧任务及其完成通知可以继续处理，单人提问不等于取消旧任务。";
const HEADERS = { team: "【本次使用团队】", solo: "【本次仅丞相】" } as const;
const BODY = "\n\n用户需求：\n";

export function formatRequest(mode: Mode, task: string): string {
  const value = task.trim();
  if (!value) throw new Error(`请在 /${mode} 后填写本次问题或任务。`);
  const instruction = mode === "team"
    ? "本条已明确选择团队。首次使用时由插件绑定协调员，请等待绑定通知再派工；已有协调员则复用。"
    : "本条明确选择单人。请自己回答或执行，不为本条调用团队。";
  return `${HEADERS[mode]}\n${instruction}\n${MODE_POLICY}${BODY}${value}`;
}

export function parseRequest(text: string): { mode: Mode; task: string } {
  const value = text.trimStart().replace(/^【本次仅主脑】/, HEADERS.solo);
  for (const mode of ["solo", "team"] as const) {
    if (value.startsWith(HEADERS[mode])) {
      const boundary = value.indexOf(BODY, HEADERS[mode].length);
      return { mode, task: (boundary >= 0 ? value.slice(boundary + BODY.length) : value.slice(HEADERS[mode].length)).trim() };
    }
  }
  const short = /^(?:\/(team|solo)(?:\s+|$)|【(团队|单人)】\s*)/.exec(value);
  if (short) return { mode: short[1] === "team" || short[2] === "团队" ? "team" : "solo", task: value.slice(short[0].length).trim() };
  return { mode: "solo", task: text };
}
