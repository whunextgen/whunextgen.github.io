// 上次在科研还是后台，按设备记（12-30）。只管显示，没有权限的人记了也不起作用（nav.ts 的 sideOf）
import type { Side } from '../nav';
const SIDE_KEY = 'zz-side';
export const readSide = (): Side => { try { return localStorage.getItem(SIDE_KEY) === 'back' ? 'back' : 'front'; } catch { return 'front'; } };
export const saveSide = (s: Side) => { try { localStorage.setItem(SIDE_KEY, s); } catch { /* 无痕模式 */ } };
