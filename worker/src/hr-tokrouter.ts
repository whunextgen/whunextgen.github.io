import {extractTokRouter, ExtractionError} from '../../scripts/hr-tokrouter-core.mjs';
import type {Run} from './index.ts';

export async function hrTokRouter(req: Request, uid: string, run: Run): Promise<Response> {
  const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
    status, headers: {'content-type':'application/json', 'cache-control':'no-store'},
  });
  const query = (sql: string, params: unknown[] = []) => run(uid, sql, params);
  try {
    if (!(await query("select has_perm('hr.manage') ok"))[0]?.ok) {
      return reply({error:'仅人事经办可以抽取邮件'}, 403);
    }
    const raw = await req.text();
    if (raw.length > 120000) return reply({error:'抽取请求过大'}, 413);
    const body = JSON.parse(raw);
    const {id, apiKey, model} = body ?? {};
    if (typeof id !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id) ||
        typeof apiKey !== 'string' || !/^[!-~]{1,512}$/.test(apiKey) ||
        typeof model !== 'string' || !/^[\w.:/@-]{1,160}$/.test(model)) {
      return reply({error:'请核对邮件、TokRouter Key 和模型 ID'}, 400);
    }
    const [mail] = await query("select id, sender, subject, body from api.hr_mail_pending where id=$1::uuid", [id]);
    if (!mail) return reply({error:'邮件已处理或不存在，请刷新邮件库'}, 409);
    if ((mail.body.match(/\uFFFD/g) ?? []).length >= 2) {
      return reply({error:'邮件正文有乱码，请先从 Gmail 核对并修复正文'}, 422);
    }
    if ((await query('select hr_mail_link_candidate($1::uuid,null) id', [id]))[0]?.id) {
      return reply({linked:true});
    }
    const files = await query('select id, filename from api.hr_mail_attachment where mail_id=$1::uuid order by id limit 6', [id]);
    const attachments = files.slice(0, 5).map(file => {
      const supplied = Array.isArray(body.attachments)
        ? body.attachments.find((item: {id?:string} | null) => item?.id === file.id) : null;
      const text = typeof supplied?.text === 'string' ? supplied.text.slice(0, 40000) : '';
      return {filename:file.filename, text, warning:!text.trim() ? '附件无法读取文字，请人工查看原件'
        : supplied?.truncated === true ? '附件文字已截断，请核对完整材料' : ''};
    });
    if (files.length > 5 && attachments.length) attachments[0].warning += ' 附件超过抽取数量上限，请人工核对';
    const data = await extractTokRouter(mail, attachments, {apiKey, model, parse:async file => file});
    await query('select hr_commit_portal_mail_extraction($1::uuid,$2::text,$3::jsonb)', [id, mail.body, JSON.stringify(data)]);
    return reply({ok:true});
  } catch (error) {
    if (error instanceof ExtractionError) return reply({error:error.message}, 422);
    if (error instanceof SyntaxError) return reply({error:'抽取请求格式有误'}, 400);
    if ((error as {code?:string})?.code === 'P0001') {
      return reply({error:'邮件状态已变化，请刷新后核对'}, 409);
    }
    return reply({error:'邮件抽取或入库失败，请刷新后重试'}, 502);
  }
}
