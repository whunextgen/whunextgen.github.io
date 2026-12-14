import {extractMailAi, ExtractionError, isMailAiConfigurationError, isMailAiProvider, MAIL_AI_PROVIDERS} from '../../scripts/hr-tokrouter-core.mjs';
import type {Run} from './index.ts';

export async function hrMailAi(req: Request, uid: string, run: Run, fetcher = fetch): Promise<Response> {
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
    const {id, apiKey, model: requestedModel, provider = 'tokrouter', mode = 'extract'} = body ?? {};
    if (!isMailAiProvider(provider) || !['test','extract'].includes(mode)) {
      return reply({error:'请选择支持的抽取服务商和操作'}, 400);
    }
    const service = MAIL_AI_PROVIDERS[provider];
    const model = requestedModel || service.defaultModel;
    if (typeof apiKey !== 'string' || !/^[!-~]{1,512}$/.test(apiKey) ||
        typeof model !== 'string' || !/^[\w.:/@-]{1,160}$/.test(model)) {
      return reply({error:'请核对 '+service.label+' Key 和模型 ID'}, 400);
    }
    if (mode === 'test') {
      const sample = {subject:'虚构科研助理申请',sender:'fixture@example.invalid',
        body:'我叫示例申请人，申请科研助理（RA），就读于虚构学院。'};
      const result = await extractMailAi(sample, [], {provider,apiKey,model,fetcher,parse:async file=>file});
      if (!result.is_application) throw new ExtractionError(service.label+' 已连接，但未识别测试申请，请核对模型 ID');
      return reply({ok:true,provider,model});
    }
    if (typeof id !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id)) {
      return reply({error:'请选择邮件'},400);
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
      return {id:file.id,filename:file.filename, text, warning:!text.trim() ? '附件无法读取文字，请人工查看原件'
        : supplied?.truncated === true ? '附件文字已截断，请核对完整材料' : ''};
    });
    if (files.length > 5 && attachments.length) attachments[0].warning += ' 附件超过抽取数量上限，请人工核对';
    // 用量和失败记到所选服务商对应的 API 资源；余额不足、限流由数据库当天提醒资源岗一次（0510）
    const usage = (input: number, output: number, error: string | null, m = model) =>
      run(null, 'select public.llm_usage_log(null, $1, $2, $3, $4::text::int, $5::text::int, $6::text::boolean, $7, $8::text::uuid)',
        [service.label, m, '人事抽取邮件', String(input), String(output), error ? 'false' : 'true', error, uid]).catch(() => null);
    let data;
    try {
      data = await extractMailAi(mail, attachments, {provider, apiKey, model, fetcher, parse:async file => file,
        onUsage: (u: {model: string; input: number; output: number}) => usage(u.input, u.output, null, u.model)});
    } catch (error) {
      if (error instanceof ExtractionError) {
        if (error.status) await usage(0, 0, `${error.status} ${error.message}`);
        const [queued] = isMailAiConfigurationError(error) ? [] : await query('select hr_queue_mail_recovery($1::uuid,$2::text,$3::text,$4::jsonb) as queued',
          [id,mail.body,error.message,JSON.stringify(attachments)]).catch(()=>[]);
        if (!queued?.queued) await query('select hr_record_pending_mail_error($1::uuid,$2::text,$3::text)',[id,mail.body,error.message]);
        return reply({error:error.message+(queued?.queued?'。已保留待补抽。':'')},422);
      }
      throw error;
    }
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
