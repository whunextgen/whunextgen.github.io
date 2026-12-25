// 人员、招聘两页各段的地址名。单独放：选页时（native/registry.tsx）只认地址，不必先载入整页
import type { CandPane, PersonPane } from './data';

const PERSON: Record<PersonPane, true> = { '': true, spans: true, units: true, onboarding: true, assess: true, leave: true, events: true, form: true };
const CAND: Record<CandPane, true> = { '': true, interview: true, mail: true, decision: true };
export const isPersonPane = (x: string): x is PersonPane => Object.hasOwn(PERSON, x);
export const isCandPane = (x: string): x is CandPane => Object.hasOwn(CAND, x);
