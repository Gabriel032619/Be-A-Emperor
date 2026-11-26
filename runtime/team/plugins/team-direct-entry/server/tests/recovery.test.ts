import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isExecutionFailure} from '../recovery.ts';

const acp = '[请求失败：provider_not_configured Provider authentication failed. (Turn execution failed)。会话仍可用，请重新发送消息重试。]';
test('ACP completion containing terminal failure enters fault triage', () => {
  assert.equal(isExecutionFailure('completed', acp), true);
  assert.equal(isExecutionFailure('failed', ''), true);
});
test('success mentioning historical errors, permission requests and cancellations are not failures', () => {
  for (const text of ['历史曾报 provider_not_configured，现在完成。', '用户需要批准工具请求。', '> ' + acp, '示例：\n' + acp]) {
    assert.equal(isExecutionFailure('completed', text), false);
  }
  assert.equal(isExecutionFailure('canceled', acp), false);
});
