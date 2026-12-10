#!/usr/bin/env node
// 上线后登记版本（0401）：经正则的 /mcp 调 release_record，记下版本号、代号、提交和这次带上的已合并 PR；
// 再按需发更新说明（release_note_send）或写明不发（release_note_skip）。
// 令牌用有 release.manage 权限的人自己在「智能体接入」建的可写令牌，从环境变量 ZHENGZE_TOKEN 读；脚本不读 .env。
//
//   ZHENGZE_TOKEN=... node scripts/release-record.mjs 1.18.34 [--codename 梅园] [--sha <提交>]
//   ZHENGZE_TOKEN=... node scripts/release-record.mjs 1.18.34 --note internal/release/v1.18.34.txt [--target assist|group]
//   ZHENGZE_TOKEN=... node scripts/release-record.mjs 1.18.34 --skip '只修了后台定时任务，成员看不到'
//
// 地址默认 https://clain-finance.pages.dev/mcp，可用 ZHENGZE_MCP 改。版本号不写时取 package.json 的 version，提交不写时取 git HEAD。
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const version = args[0] && !args[0].startsWith('--') ? args[0] : JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const token = process.env.ZHENGZE_TOKEN;
const url = process.env.ZHENGZE_MCP || 'https://clain-finance.pages.dev/mcp';
if (!token) { console.error('请设环境变量 ZHENGZE_TOKEN（有 release.manage 权限的可写令牌）'); process.exit(2); }
let sha = opt('--sha');
if (!sha) { try { sha = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { sha = undefined; } }

let id = 0;
async function action(name, a) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name: 'call_action', arguments: { action: name, args: a } } }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`${name}：${r.status} ${j.error?.message ?? ''}`);
  const c = j.result?.content?.[0]?.text ?? '';
  if (j.result?.isError) throw new Error(`${name}：${c}`);
  return c ? JSON.parse(c) : null;
}

await action('release_record', { version, codename: opt('--codename'), sha, summary: opt('--summary') });
console.log(`已登记 v${version}${sha ? `（${sha.slice(0, 7)}）` : ''}`);
const note = opt('--note'), skip = opt('--skip');
if (note) {
  await action('release_note_send', { version, body: readFileSync(note, 'utf8'), target: opt('--target') });
  console.log('更新说明已排队，由正则发出');
} else if (skip) {
  await action('release_note_skip', { version, note: skip });
  console.log('已记为不发更新说明');
} else console.log('更新说明待发：在正则「反馈 › 版本」里发，或带 --note 再跑一次');
