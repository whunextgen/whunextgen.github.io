-- 0810 API 对账改为按需：有操作单、换方式、指定 key 时才连平台，不再每 4 小时核对一遍；中心负责人可以在网页上点「核对一次」。
-- 指南：已同步（web/src/guide.tsx 的「资源 › API」自动对账一段）

-- 每小时在库里看一次，平时不连平台：换方式以后还没有成功核对过的接着试；开着时到了再试时间却没叫醒的，补叫一次
create or replace function api_sync_tick() returns int language plpgsql security definer set search_path = public as $$
declare s api_sync_state;
begin
  perform api_sync_system();
  select * into s from api_sync_state;
  if s.mode is null or s.mode = 'off' or api_sync_actor() is null or s.running_until > now() then return 0; end if;
  if s.last_ok_at is null or (s.mode = 'on' and api_sync_next() <= now()) then
    perform due_wake('apiSync');
    return 1;
  end if;
  return 0;
end $$;

-- 核对一次：只叫醒，办什么仍看方式（试看只读平台）
create or replace function check_api_sync() returns void language plpgsql security definer set search_path = public as $$
declare s api_sync_state;
begin
  perform api_sync_director();
  select * into s from api_sync_state;
  if s.mode is null or s.mode = 'off' then raise exception '方式是「关」，先改成「试看」或「开」'; end if;
  if api_sync_actor() is null then raise exception '先连接 GreatRouter'; end if;
  if s.running_until > now() then raise exception '正在核对，稍等再看'; end if;
  perform due_wake('apiSync');
end $$;
select expose('check_api_sync()');
