export type DeepSeekSettings = {
  apiKey: string;
  model: string;
};

export const DEEPSEEK_DEFAULT_MODEL = 'deepseek-flash';

export function deepSeekStorageKey(userId: string) {
  return 'clain.hr.deepseek.v1.' + userId;
}

export function validateDeepSeekSettings(
  value: { apiKey?: unknown; model?: unknown },
): DeepSeekSettings | null {
  const apiKey = typeof value.apiKey === 'string' ? value.apiKey.trim() : '';
  const model = typeof value.model === 'string' ? value.model.trim() : '';

  if (!/^[!-~]{1,512}$/.test(apiKey)) return null;
  if (!/^[A-Za-z0-9_.:/@-]{1,160}$/.test(model)) return null;

  return { apiKey, model };
}

export function readDeepSeekSettings(storage: Pick<Storage, 'getItem'>, userId: string) {
  try {
    const serialized = storage.getItem(deepSeekStorageKey(userId));
    if (!serialized) return null;

    const value: unknown = JSON.parse(serialized);
    if (!value || typeof value !== 'object') return null;

    return validateDeepSeekSettings(value as { apiKey?: unknown; model?: unknown });
  } catch {
    return null;
  }
}

export function writeDeepSeekSettings(
  storage: Pick<Storage, 'setItem'>,
  userId: string,
  value: DeepSeekSettings,
) {
  const valid = validateDeepSeekSettings(value);
  if (!valid) throw new Error('请检查 DeepSeek Key 和模型 ID。');

  storage.setItem(deepSeekStorageKey(userId), JSON.stringify(valid));
}

export function clearDeepSeekSettings(
  storage: Pick<Storage, 'removeItem'>,
  userId: string,
) {
  storage.removeItem(deepSeekStorageKey(userId));
}
