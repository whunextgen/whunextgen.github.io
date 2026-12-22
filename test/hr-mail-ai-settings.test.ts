import assert from 'node:assert/strict';
import {
  clearDeepSeekSettings,
  deepSeekStorageKey,
  readDeepSeekSettings,
  validateDeepSeekSettings,
  writeDeepSeekSettings,
} from '../web/src/pages/hr/mail-ai-settings.ts';

const values = new Map();
const storage = {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value),
  removeItem: key => values.delete(key),
};

assert.deepEqual(validateDeepSeekSettings({
  apiKey: '  fictional-deepseek-key  ',
  model: 'deepseek-flash',
}), { apiKey: 'fictional-deepseek-key', model: 'deepseek-flash' });
assert.equal(validateDeepSeekSettings({ apiKey: '', model: 'deepseek-flash' }), null);
assert.equal(validateDeepSeekSettings({ apiKey: 'fixture', model: 'model with spaces' }), null);
assert.equal(validateDeepSeekSettings({ apiKey: 'fixture\ninvalid', model: 'deepseek-flash' }), null);

writeDeepSeekSettings(storage, 'fictional-user', {
  apiKey: 'fictional-deepseek-key',
  model: 'deepseek-flash',
});
assert.equal(values.has(deepSeekStorageKey('other-fictional-user')), false);
assert.deepEqual(readDeepSeekSettings(storage, 'fictional-user'), {
  apiKey: 'fictional-deepseek-key',
  model: 'deepseek-flash',
});
clearDeepSeekSettings(storage, 'fictional-user');
assert.equal(readDeepSeekSettings(storage, 'fictional-user'), null);

const brokenStorage = { getItem: () => '{broken json' };
assert.equal(readDeepSeekSettings(brokenStorage, 'fictional-user'), null);

console.log('DeepSeek settings persist locally, validate inputs, and stay isolated per user');
