import type {MailAiConfig} from './portal-extract';

export type MailAiProvider = MailAiConfig['provider'];
export type MailAiSettings = {
  active: MailAiProvider;
  providers: Partial<Record<MailAiProvider, Omit<MailAiConfig, 'provider'>>>;
};

export const mailAiDefaults: Record<MailAiProvider, string> = {deepseek:'deepseek-flash',tokrouter:''};
const storageKey = (uid:string)=>'clain.hr.mail-ai.v1.'+uid;

export function readMailAiSettings(storage: Storage, uid:string): MailAiSettings {
  const settings:MailAiSettings={active:'deepseek',providers:{}};
  try {
    const stored=JSON.parse(storage.getItem(storageKey(uid))??'null');
    if(stored?.active==='tokrouter')settings.active='tokrouter';
    for(const provider of ['deepseek','tokrouter'] as const) {
      const entry=stored?.providers?.[provider];
      if(typeof entry?.apiKey==='string'&&typeof entry?.model==='string'&&entry.apiKey.trim()&&entry.model.trim()){
        settings.providers[provider]={apiKey:entry.apiKey,model:entry.model};
      }
    }
  } catch {
    return settings;
  }
  return settings;
}

export function writeMailAiSettings(storage: Storage, uid:string, settings:MailAiSettings) {
  storage.setItem(storageKey(uid),JSON.stringify(settings));
}
