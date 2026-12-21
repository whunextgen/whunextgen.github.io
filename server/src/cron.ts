// 定时任务：Cloudflare 上是 crons = ["*/5 * * * *"]，这里在进程内按整 5 分钟触发 scheduled()。
// 上一轮没跑完的，这一轮跳过（不叠着跑，库里的 cron_run 本身也按到期判断，漏一轮不丢事）
export function startCron(tick: () => Promise<void>, everyMs = 5 * 60_000, log = console) {
  let running = false, timer: NodeJS.Timeout | null = null, stopped = false;
  const fire = async () => {
    if (stopped) return;
    if (running) { log.warn('定时任务：上一轮还在跑，跳过这一轮'); schedule(); return; }
    running = true;
    const t0 = Date.now();
    try { await tick(); } catch (e) { log.error('定时任务出错', e); }
    finally { running = false; log.log(`定时任务一轮用时 ${Date.now() - t0} ms`); schedule(); }
  };
  // 对齐到整 5 分钟后 5 秒，和原来 Cloudflare 的节奏一致
  const schedule = () => { if (!stopped) timer = setTimeout(fire, everyMs - (Date.now() % everyMs) + 5_000); };
  schedule();
  return {
    runNow: fire,
    stop: () => { stopped = true; if (timer) clearTimeout(timer); },
    get running() { return running; },
  };
}
