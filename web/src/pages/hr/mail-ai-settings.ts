import type {MailAiConfig} from './portal-extract';

export type MailAiProvider = MailAiConfig['provider'];
export type MailAiSettings = {
  active: MailAiProvider;
  providers: Partial<Record<MailAiProvider, Omit<MailAiConfig, 'provider'>>>;
};

export const mailAiDefaults: Record<MailAiProvider, string> = {deepseek:'deepseek-flash',tokrouter:''};
export const mailAiStorageKey = (uid:string)=>'clain.hr.mail-ai.v1.'+uid;

// 已交给 Codex 补抽（待补抽或补抽中）的邮件不能再由页面直接抽取，避免同一封邮件被处理两次。
export const mailRecoveryActive = (status?: string) => status === 'queued' || status === 'running';

export function validateMailAiEntry(entry: unknown): Omit<MailAiConfig, 'provider'> | undefined {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
  const {apiKey,model} = entry as Record<string, unknown>;
  if (typeof apiKey !== 'string' || typeof model !== 'string') return;
  const credential = apiKey.trim(), modelId = model.trim();
  if (!/^[!-~]{1,512}$/.test(credential) || !/^[\w.:/@-]{1,160}$/.test(modelId)) return;
  return {apiKey:credential,model:modelId};
}

export function resolveMailAiSettings(settings: unknown): MailAiSettings {
  const raw = (settings ?? {}) as Partial<MailAiSettings>;
  const providers: MailAiSettings['providers'] = {};
  for (const name of ['deepseek','tokrouter'] as const) {
    const entry = validateMailAiEntry(raw.providers?.[name]);
    if (entry) providers[name] = entry;
  }
  const active = raw.active === 'tokrouter' && providers.tokrouter ? 'tokrouter'
    : providers.deepseek || !providers.tokrouter ? 'deepseek' : 'tokrouter';
  return {active,providers};
}

export function readMailAiSettings(storage: Storage, uid:string): MailAiSettings {
  try {
    return resolveMailAiSettings(JSON.parse(storage.getItem(mailAiStorageKey(uid)) ?? 'null'));
  } catch {
    return resolveMailAiSettings(null);
  }
}

export function writeMailAiSettings(storage: Storage, uid:string, settings:MailAiSettings) {
  storage.setItem(mailAiStorageKey(uid), JSON.stringify(resolveMailAiSettings(settings)));
}
