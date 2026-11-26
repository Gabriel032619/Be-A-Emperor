// This classifies only native turn failures or the adapter's entire terminal
// failure wrapper. Merely quoting an error in a successful report is not a fault.
export function isExecutionFailure(outcome: string, text: string): boolean {
  if (outcome === "canceled") return false;
  if (outcome === "failed") return true;
  return /^\s*\[请求失败：[\s\S]*会话仍可用，请重新发送消息重试。\]\s*$/.test(text);
}

export function recoveryNotice(root: string): string {
  return `\n【执行故障分诊】本回合包含真实执行失败；即使 ACP 将 outcome 标为 completed，也不代表合同执行完成。` +
    `先读取最新 ${root}/roles/lead.txt、${root}/roles/brick.txt 和本 run 状态。` +
    `provider_not_configured / Provider authentication failed 是服务错误标签，不等同于用户或宿主拒绝工具权限，也不能据此断言密钥过期或额度耗尽。` +
    `核对原会话、失败日志、实际工具执行与产物。仅确认尚未产生业务副作用时，可在原会话至多补一次重试；已有一次失败重试就不要再重发。` +
    `若同一服务连续两回合无法执行、原会话仍不能恢复且有剩余合同，必须进入砖接替检查，不能只把启用砖当作新的授权请求。` +
    `用户已授权砖用现有 Kimi profile 接替故障员工；协调员的接替由丞相负责。` +
    `先确认没有待批权限、明确权限拒绝、用户暂停或并行写入；保留已完成任务、实验预算和结果不明的操作。` +
    `用含 replacement 的任务卡 prepare --role brick，由正确父会话原生创建；砖只读交接并报告 ready，作为其 harness 可用性的检查。` +
    `ready 后才 takeover 登记，成功后再发剩余合同；未 ready 不接管，砖也不可用则报告共同依赖故障，不连环创建替身。` +
    `该流程不修改原 GLM 的模型、凭据或权限，不允许砖执行被用户/宿主拒绝的动作；真实权限等待仍等待用户。` +
    `故障接替与更换原员工模型是两件事。只有必要的新权限、范围或预算才请用户批准。\n`;
}
