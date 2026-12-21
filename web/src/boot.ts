// 入口：英文界面先载入词典，再加载页面代码（页面模块顶层的 t() 在加载时就要查到英文）。词典载入失败的照旧显示中文
import { loadLang } from './i18n';

loadLang().catch(() => null).finally(() => import('./app/entry'));
