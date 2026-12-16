// 改版后的预算页（native/finance/Budget.tsx）：各步的主操作（批准方案、评定完成、核算完成、登记已报学校、登记学校下达）在工具栏上。
// 正文仍是这几个旧组件，读到 true 时不再画同一个按钮，以工具栏为准；旧页面（#/budget、旧版年度预算页）不变。
import { createContext, useContext } from 'react';

export const PrimaryInToolbar = createContext(false);
export const usePrimaryInToolbar = () => useContext(PrimaryInToolbar);
