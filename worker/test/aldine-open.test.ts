// Aldine 的 MCP：哪些路径不要求正则登录，其余 /nas/ 下照旧要登录
import { aldineOpen, isAldineAsMeta, aldineAsMeta, ALDINE_OAUTH_API } from '../src/index.ts';
let bad = 0, n = 0; const ok = (c: unknown, name: string) => { n++; if (!c) { bad++; console.log('FAIL', name); } };
const B = 'https://clain-finance.pages.dev';
const open = (p: string) => aldineOpen(new URL(B + p));
ok(open('/nas/aldine/mcp'), 'MCP 接口');
ok(open('/.well-known/oauth-authorization-server/nas/aldine'), '根上的授权服务发现');
ok(open('/.well-known/oauth-protected-resource/nas/aldine/mcp'), '根上的资源发现');
ok(open('/nas/aldine/.well-known/oauth-authorization-server'), '前缀下的发现');
ok(open('/nas/aldine/oauth/token'), '换令牌');
ok(open('/nas/aldine/oauth/register'), '登记客户端');
ok(!open('/nas/aldine/oauth/authorize'), '授权页仍要正则登录');
ok(open('/nas/aldine/api/projects/392wco2fhg/output?branch=main&path=.aldine-out%2Fmain.pdf&exp=1&sig=x'), '带签名的 PDF');
ok(!open('/nas/aldine/api/projects/392wco2fhg/output?branch=main&path=.aldine-out%2Fmain.pdf'), '不带签名的 PDF 要登录');
ok(!open('/nas/aldine/api/projects/392wco2fhg/file?path=main.tex&exp=1&sig=x'), '其他接口带签名参数也要登录');
ok(!open('/nas/aldine/'), 'Aldine 首页要登录');
ok(!open('/nas/aldine/mcp/x'), 'MCP 只放行这一条');
ok(!open('/nas/'), 'NAS 测试页要登录');
ok(!open('/.well-known/oauth-authorization-server'), '根上别的发现文档不放行');
ok(isAldineAsMeta('/.well-known/oauth-authorization-server/nas/aldine') && isAldineAsMeta('/nas/aldine/.well-known/oauth-authorization-server'), '两处授权服务元数据都改写');
ok(!isAldineAsMeta('/.well-known/oauth-protected-resource/nas/aldine/mcp'), '资源元数据不改写');
{ const m = aldineAsMeta({ issuer: 'x', registration_endpoint: 'r', client_id_metadata_document_supported: true });
  ok(m.client_id_metadata_document_supported === false && m.registration_endpoint === 'r' && m.issuer === 'x', '关掉 CIMD，自注册和其余字段保留'); }
ok(ALDINE_OAUTH_API.length === 2 && ALDINE_OAUTH_API.every((p) => p.startsWith('/api/oauth/')), '同意页的两个接口送回 Aldine');
console.log(bad ? `aldine-open: ${bad}/${n} failed` : `aldine-open: ${n} ok`);
if (bad) process.exit(1);
