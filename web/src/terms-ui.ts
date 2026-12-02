// terms.ts 的叫法在页面上的显示：按界面语言翻译。terms.ts 本身保持中文（scripts/terms-sql.mjs 用它生成数据库迁移）
import { GLOSSARY as BASE_GLOSSARY, GLOSSARY_LINK, TERMS, act as baseAct, word as baseWord, type Term, type TermKey } from './terms';
import { lang, t } from './i18n';

export { GLOSSARY_LINK };
export const word = (k: TermKey) => t(baseWord(k));
// 句中用：英文小写（Stage draft → stage draft），中文不变
export const wordLower = (k: TermKey) => (lang === 'en' ? word(k).toLowerCase() : word(k));
// 英文里动词和对象之间有空格，对象小写：Submit stage draft
export const act = (verb: 'submit' | 'view' | 'edit' | 'withdraw', obj: TermKey) =>
  lang === 'en' ? `${word(verb)} ${wordLower(obj)}` : baseAct(verb, obj);
export const explain = (k: TermKey) => {
  const x = TERMS[k] as Term;
  return x.explain ? `${word(k)}${t('：')}${t(x.explain.replace(/（原来叫[^）]*）$/, ''))}` : word(k);
};
export const GLOSSARY: [string, string][] = BASE_GLOSSARY.map(([w, d]) => [t(w), t(d)]);
