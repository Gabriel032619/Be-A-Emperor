import {withTeamConnection} from '__PASEO_HOME__/teams/team/configuration/runtime.mjs';
// Paseo-facing adapter: connection fields are edited in Paseo's ZCode environment.
import { mkdirSync, writeFileSync, renameSync, unlinkSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const sharedFile = process.env.ZCODE_SHARED_API_CONFIG;
const shared = sharedFile ? withTeamConnection(JSON.parse(readFileSync(sharedFile, 'utf8')), 'zcode') : null;
const apiUrl = shared?.apiBaseUrl || process.env.ZCODE_API_URL?.trim();
const apiKey = shared?.apiKey || process.env.ZCODE_API_KEY?.trim();
const modelIds = shared?.models?.zcode || [process.env.ZCODE_MODEL_ID?.trim()].filter(Boolean);
const model = modelIds[0];
const kind = shared ? 'openai-compatible' : (process.env.ZCODE_API_FORMAT || 'openai-compatible');
if (!apiUrl || !apiKey || !model) {
  console.error('ZCode 尚未配置：请在 Paseo → Settings → 此主机 → Providers → ZCode (Local) → Environment 填写 ZCODE_API_URL、ZCODE_API_KEY、ZCODE_MODEL_ID，然后保存并新建会话。');
  process.exit(1);
}
try {
  const url = new URL(apiUrl);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error();
} catch {
  console.error('ZCODE_API_URL 必须是完整的 http(s) API base URL。');
  process.exit(1);
}
if (!['openai-compatible', 'anthropic'].includes(kind)) {
  console.error('ZCODE_API_FORMAT 仅支持 openai-compatible 或 anthropic。');
  process.exit(1);
}
const root = '__PASEO_HOME__/integrations/zcode-home/.zcode';
const configDir = process.env.PASEO_TEAM_ROLE ? join(root, 'v2', 'team-connections', String(process.pid)) : join(root, 'v2');
mkdirSync(configDir, { recursive: true, mode: 0o700 });
const config = {
  provider: {
    'paseo-custom': {
      name: 'Paseo 统一网关', kind, enabled: true,
      options: { baseURL: apiUrl.replace(/\/$/, ''), apiKey, apiKeyRequired: true },
      models: Object.fromEntries(modelIds.map(id => [id, { name: id, ...(id === 'z-ai/glm-5.4' ? { reasoning: { enabled: true, variants: ['disabled', 'enabled'], defaultVariant: 'enabled' } } : {}) }])),
    },
  },
};
const temporary = join(configDir, `config.${process.pid}.tmp`);
try {
  const legacyText = JSON.stringify(config, null, 2) + '\n';
  let legacySame = false; try { legacySame = readFileSync(join(configDir, 'config.json'), 'utf8') === legacyText; } catch {}
  if (!legacySame) { writeFileSync(temporary, legacyText, { mode: 0o600, flag: 'wx' }); renameSync(temporary, join(configDir, 'config.json')); }
  // Recent ZCode versions build the runtime registry from provider_config.json.
  const modern = {
    schemaVersion: 1,
    config: {
      providerConfigRules: { providerRules: [{
        providerId: 'paseo-custom', providerName: 'Paseo 统一网关', enabled: true,
        config: { group: 'standard-personal', personalModelIds: modelIds, access: { type: 'api-key', apiKey }, api: { type: kind === 'anthropic' ? 'anthropic-messages' : 'openai-chat-completions', baseUrl: apiUrl.replace(/\/$/, '') } }
      }] },
      modelConfigRules: { providerModelRules: modelIds.map(id => ({ providerId: 'paseo-custom', modelId: id, config: { enabled: true } })), manualProviderModelRules: [] }
    }
  };
  const modernTemp = join(configDir, `providers.${process.pid}.tmp`);
  const modernText = JSON.stringify(modern, null, 2) + '\n';
  let modernSame = false; try { modernSame = readFileSync(join(configDir, 'provider_config.json'), 'utf8') === modernText; } catch {}
  if (!modernSame) { writeFileSync(modernTemp, modernText, { mode: 0o600, flag: 'wx' }); renameSync(modernTemp, join(configDir, 'provider_config.json')); }
} finally {
  try { unlinkSync(temporary); } catch {}
}
const env = { ...process.env, ZCODE_HOME: root, ZCODE_PROVIDER: 'paseo-custom', ZCODE_MODEL: model };
env.ZCODE_DATA_BASE_DIR = '__PASEO_HOME__/integrations/zcode-home';
env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE = join(configDir, 'provider_config.json');
env.ZCODE_BUILTIN_PROVIDER_CONFIG_FILE = '__ZCODE_BUILTIN__';
delete env.ZCODE_API_KEY;
const child = spawn('__NODE_BIN__', [
  '__PASEO_HOME__/integrations/zcode-acp/node_modules/zcode-acp-server/dist/index.js',
], { env, stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('error', () => { console.error('无法启动 ZCode ACP 桥接器。'); process.exit(1); });
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
