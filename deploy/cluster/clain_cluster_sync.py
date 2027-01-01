#!/usr/bin/env python3
"""GPU 集群和正则的同步程序：在集群登录节点上跑，每分钟来正则取一次单、办完报回。

只用 Python 3.10 标准库。正则不连集群，也不存集群的口令和私钥；这里只有一把只能取单和报回的令牌。
两把锁：正则的方式是「开」，并且本机配置 local_enable_write = yes，才会改集群；否则只读，报回准备怎么改。
安装、试看、退回见同目录的 README.md；接口见 docs/cluster-sync.md。

规矩：
  外部命令一律用参数数组，不经 shell；正则给的和申请人填的都再校验一遍。
  命令出错、该有内容却是空的，都当失败，不当作「没有」。
  每个写操作之后回读核对，对上了才算办成。
  只动 unit_* 这些 QOS 和配置里的那个 Slurm 账户；不清用量计数，不删 Linux 账号和数据，不取消作业。
"""
from __future__ import annotations

import argparse
import configparser
import fcntl
import json
import os
import re
import stat
import subprocess
import sys
import time
import traceback
import urllib.error
import urllib.request

USER = re.compile(r'[a-z_][a-z0-9_.-]{0,31}')
UNIT_QOS = re.compile(r'unit_[a-z0-9_]{1,80}')
UUID = re.compile(r'[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}')
DAY = re.compile(r'\d{4}-\d{2}-\d{2}')
TOKEN = re.compile(r'clain_[A-Za-z0-9_-]{43}')
NAME = re.compile(r'[a-z0-9][a-z0-9_.-]{0,31}')
KEY = re.compile(r'(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(256|384|521)|sk-ssh-ed25519@openssh\.com|sk-ecdsa-sha2-nistp256@openssh\.com) [A-Za-z0-9+/]{40,2000}={0,3}')
# 系统保留的名字；uid 小于 1000 的另按 getent 判断
RESERVED = frozenset('root admin administrator slurm munge daemon nobody nogroup bin sys sync games man lp mail news uucp proxy www-data backup list irc '
                     'gnats ubuntu sshd sudo adm wheel docker postgres mysql clainsync clain systemd-network systemd-resolve messagebus syslog'.split())
MAX_OUT = 64 * 1024 * 1024
HOUR_GAP, RATIO_GAP = 1.0, 0.02      # 对账容差：超过 1 卡时且超过 2% 才算对不上
LAG_MINUTES = 10                     # Slurm 每隔几分钟才把在跑的作业记进计数，按在用的卡数放宽这么多分钟
MASS_MIN, MASS_RATIO = 3, 0.20       # 一次要撤掉超过 3 个且超过 20% 的名单，整步停手


class Halt(Exception):
    """这一步停下，原因报给正则。"""


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ---------- 配置 ----------
class Config:
    def __init__(self, path: str):
        c = configparser.ConfigParser(interpolation=None)
        with open(path, encoding='utf-8') as f:
            c.read_file(f)
        s = c['sync']
        self.url = s.get('portal_url', '').strip().rstrip('/')
        if not re.fullmatch(r'https://[A-Za-z0-9.-]+(:\d+)?|http://127\.0\.0\.1:\d+', self.url):
            raise Halt('portal_url 要写成 https://域名')
        self.token_file = s.get('token_file', '/etc/clain-cluster-sync/token')
        self.account = s.get('account', 'clain').strip()
        self.cluster = s.get('cluster', '').strip()
        if not NAME.fullmatch(self.account) or self.account == 'root' or (self.cluster and not NAME.fullmatch(self.cluster)):
            raise Halt('account 或 cluster 写得不对')
        self.write = s.getboolean('local_enable_write', fallback=False)
        self.bin = s.get('slurm_bin', '/usr/bin').rstrip('/')
        self.sudo = s.get('sudo', '/usr/bin/sudo')
        self.helper = s.get('account_helper', '/usr/local/sbin/clain-cluster-adduser')
        self.state_dir = s.get('state_dir', '/var/lib/clainsync')
        self.protect = {'root', 'clainsync'} | {x for x in re.split(r'[\s,]+', s.get('protect_users', '')) if x}
        self.idle = {'', 'no_gpu', 'normal'} | {x for x in re.split(r'[\s,]+', s.get('idle_qos', '')) if x}   # 默认 QOS 是这几个的，可以改成研究单元的
        self.emails = s.get('emails_file', '').strip()
        self.gpu_model = s.get('gpu_model', '').strip()[:40]
        self.every = {'nodes': s.getint('nodes_minutes', fallback=60), 'users': s.getint('users_minutes', fallback=5),
                      'usage': s.getint('usage_minutes', fallback=5), 'shadow': s.getint('shadow_minutes', fallback=5)}


def read_token(path: str) -> str:
    st = os.stat(path)
    if st.st_mode & 0o007:
        raise Halt('令牌文件别的用户也能读，先改成 640')
    with open(path, encoding='ascii') as f:
        v = f.read().strip()
    if not TOKEN.fullmatch(v):
        raise Halt('令牌文件里不是正则的访问令牌')
    return v


def read_emails(path: str) -> dict:
    """集群管理员登记的邮箱，一行「用户名 邮箱」。用来把集群用户对到成员本人，所以不能是用户自己改得了的文件"""
    st = os.stat(path)
    if st.st_mode & 0o022 or st.st_uid not in (0, os.geteuid()):
        raise Halt('邮箱登记文件要归 root，别的用户不能写')
    with open(path, encoding='utf-8') as f:
        rows = [x.split() for x in f if x.strip() and not x.startswith('#')]
    return {r[0]: r[1] for r in rows if len(r) == 2 and USER.fullmatch(r[0]) and re.fullmatch(r'[^@\s]+@[^@\s]+', r[1]) and len(r[1]) <= 200}


# ---------- 正则 ----------
class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):   # 不跟着跳转走，免得把令牌带到别处
        return None


class Portal:
    def __init__(self, url: str, token: str):
        self.url, self._token = url, token
        self._open = urllib.request.build_opener(_NoRedirect).open

    def post(self, path: str, body: dict) -> dict:
        req = urllib.request.Request(self.url + path, data=json.dumps(body, ensure_ascii=False).encode(), method='POST', headers={
            'authorization': 'Bearer ' + self._token, 'content-type': 'application/json', 'user-agent': 'clain-cluster-sync/1'})
        try:
            with self._open(req, timeout=30) as r:
                out = json.loads(r.read(16 * 1024 * 1024))
        except urllib.error.HTTPError as e:
            try:
                why = str(json.loads(e.read(4096)).get('error', ''))[:200]
            except Exception:
                why = ''
            raise Halt(f'正则返回 {e.code} {why}'.strip()) from None
        except (OSError, ValueError) as e:
            raise Halt(f'连不上正则，或返回的不是 JSON（{type(e).__name__}）') from None
        if not isinstance(out, dict) or not isinstance(out.get('result'), dict):
            raise Halt('正则返回的内容不完整')
        return out['result']


# ---------- 取来的单子：再校验一遍 ----------
def check_order(o: dict) -> dict:
    if o.get('mode') not in ('shadow', 'on'):
        raise Halt('单子里没有方式')
    for k in ('units', 'keep', 'requests', 'closes'):
        if not isinstance(o.get(k), list):
            raise Halt(f'单子里缺 {k}')
    if not o['units'] or not o['keep']:
        raise Halt('研究单元或保留名单是空的，不照办')
    if not (isinstance(o.get('period_at'), int) and isinstance(o.get('now'), int) and DAY.fullmatch(str(o.get('period'))) and DAY.fullmatch(str(o.get('prev')))):
        raise Halt('单子里的期次有误')
    if abs(time.time() - o['now']) > 300:
        raise Halt('本机时间和正则差了 5 分钟以上，先校时')
    if not 0 <= o['now'] - o['period_at'] < 14 * 86400:
        raise Halt('单子里的期次有误')
    units, bad, names = [], [], [str(u.get('qos')) if isinstance(u, dict) else '' for u in o['units']]
    num = lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v < 1e10
    for u in o['units']:
        if not isinstance(u, dict) or not UUID.fullmatch(str(u.get('id'))):
            raise Halt('单子里的研究单元有误')
        good = (UNIT_QOS.fullmatch(str(u.get('qos'))) and names.count(u['qos']) == 1 and isinstance(u.get('minutes'), int) and num(u['minutes'])
                and isinstance(u.get('cap'), int) and 1 <= u['cap'] <= 1000 and all(num(u.get(k)) for k in ('used', 'used_cur', 'used_prev'))
                and isinstance(u.get('active'), bool) and isinstance(u.get('users'), list) and all(isinstance(x, str) and USER.fullmatch(x) for x in u['users']))
        (units if good else bad).append(u)
    keep = {}
    for k in o['keep']:
        if not isinstance(k, dict) or not isinstance(k.get('user'), str) or not USER.fullmatch(k['user']):
            raise Halt('保留名单里的用户名有误')
        keep[k['user']] = k.get('ok') is True
    for k in ('requests', 'closes'):
        if not all(isinstance(r, dict) and UUID.fullmatch(str(r.get('id'))) for r in o[k]):
            raise Halt('申请或停用单有误')
    return {**o, 'units': units, 'bad': bad, 'keep': keep}


# ---------- 解析 Slurm 的输出 ----------
def tres(v: str) -> dict:
    return dict(x.split('=', 1) for x in v.split(',') if '=' in x)


def parse_nodes(text: str, model: str = '') -> list:
    out = []
    for line in text.splitlines():
        if not line.startswith('NodeName='):
            continue
        f = lambda k: (m.group(1) if (m := re.search(rf'(?:^|\s){k}=(\S*)', line)) else '')
        gpus, models = 0, []
        for m in re.finditer(r'(?:^|,)gpu(?::([A-Za-z][\w.-]*))?:(\d+)', f('Gres')):
            gpus += int(m.group(2))
            if m.group(1) and m.group(1).upper() not in models:
                models.append(m.group(1).upper())
        out.append({'name': f('NodeName'), 'partitions': [p for p in f('Partitions').split(',') if p], 'gpus': gpus,
                    'gpu_model': ('/'.join(models) or model)[:40] or None if gpus else None, 'state': (f('State') or 'UNKNOWN')[:60]})
    return out


def parse_counters(text: str) -> dict:
    """assoc_mgr 里每个 QOS 一行，gres/gpu=上限(现在)：GrpTRES 里是在用的卡数，GrpTRESMins 里是累计用掉的分钟"""
    out = {}
    for line in text.splitlines():
        q = re.match(r'\s*QOS=([^(\s]+)\(', line)
        if not q:
            continue
        def pick(field):
            seg = re.search(rf'\s{field}=(\S+)', line)
            m = re.search(r'(?:^|,)gres/gpu=[^(,]*\((\d+(?:\.\d+)?)\)', seg.group(1)) if seg else None
            return float(m.group(1)) if m else None
        out[q.group(1).lower()] = {'minutes': pick('GrpTRESMins'), 'gpus': pick('GrpTRES') or 0}
    return out


def parse_usage(text: str, window: int) -> dict:
    out = {}
    for line in text.splitlines():
        f = line.strip().split('|')
        if len(f) != 4:
            raise Halt('sacct 的输出格式不对')
        gpu, secs = tres(f[2]).get('gres/gpu', '0'), f[3] or '0'
        if not gpu.isdigit() or not secs.isdigit():
            raise Halt('sacct 的输出格式不对')
        out[f[1].lower()] = out.get(f[1].lower(), 0.0) + int(gpu) * min(int(secs), window) / 3600
    return out


def gap(a: float, b: float, slack: float = 0.0) -> bool:
    d = abs(a - b)
    return d > HOUR_GAP + slack and d > RATIO_GAP * max(a, b) + slack


# ---------- 一轮 ----------
class Round:
    def __init__(self, cfg: Config, order: dict, state: dict, act: bool, allow_mass: bool = False):
        self.c, self.o, self.state, self.act, self.allow_mass = cfg, order, state, act, allow_mass
        self.r = {'requests': [], 'closes': [], 'usage': [], 'acks': [], 'done': [], 'plan': [], 'items': [], 'errors': [], 'counts': {}}
        self.marks: dict = {}                      # 报成以后才记进状态文件
        self._nodes = self._jobs = None
        self.assoc: dict = {}                      # 账户下的用户 → {qos: 每条关联的 QOS 集合, default: 默认 QOS}
        self.qos: dict = {}
        self.used = {u['id']: u['used'] for u in order['units']}
        self.fresh = False                         # 这一轮有没有现算过用量
        self.held: set = set()                     # 停手的单元的 QOS：额度和名单都不动

    # ---- 命令 ----
    def _run(self, argv, stdin=None, timeout=90):
        env = {'PATH': '/usr/sbin:/usr/bin:/sbin:/bin', 'LC_ALL': 'C'}
        if os.environ.get('SLURM_CONF'):
            env['SLURM_CONF'] = os.environ['SLURM_CONF']
        try:
            p = subprocess.run(argv, input=stdin, stdin=None if stdin is not None else subprocess.DEVNULL, capture_output=True, text=True,
                               errors='replace', timeout=timeout, env=env, check=False)
        except (OSError, subprocess.TimeoutExpired) as e:
            raise Halt(f'{os.path.basename(argv[0])} 没有跑成（{type(e).__name__}）') from None
        if len(p.stdout) > MAX_OUT:
            raise Halt(f'{os.path.basename(argv[0])} 的输出过长')
        return p

    def read(self, tool: str, *args, empty_ok=False) -> str:
        p = self._run([f'{self.c.bin}/{tool}', *args])
        if p.returncode != 0:
            raise Halt(f'{tool} 出错（{p.returncode}）：{last_line(p.stderr)}')
        if not p.stdout.strip() and not empty_ok:
            raise Halt(f'{tool} 没有给出内容，当作没读到')
        return p.stdout

    def sacctmgr(self, *args) -> str:
        """改集群的只有这一处（另有开账号的助手）。返回出错的最后一行；成没成以回读为准"""
        if not self.act:
            raise RuntimeError('试看时不该改集群')
        log('执行 sacctmgr -i', *args)
        p = self._run([f'{self.c.bin}/sacctmgr', '-i', *args])
        return last_line(p.stderr) or last_line(p.stdout) if p.returncode else ''

    # ---- 记下 ----
    def plan(self, kind, **f):
        self.r['plan'].append({'kind': kind, **f})

    def done(self, kind, **f):
        self.r['done'].append({'kind': kind, **f})

    def item(self, kind, **f):
        if not any(v['kind'] == kind and all(v.get(k) == f.get(k) for k in ('project', 'user')) for v in self.r['items']):
            self.r['items'].append({'kind': kind, **f})

    def error(self, text):
        log('没办成：', text)
        self.r['errors'].append(text[:300])

    def step(self, name, fn):
        try:
            fn()
            return True
        except Halt as e:
            self.error(f'{name}：{e}')
        except Exception as e:   # 程序自己的错：这一步停下，别的照常
            log(traceback.format_exc())
            self.error(f'{name}：程序出错（{type(e).__name__}）')
        return False

    def due(self, what) -> bool:
        return not self.act or time.time() - self.state.get(what, 0) >= self.c.every[what] * 60 - 20

    # ---- 读 ----
    def nodes(self) -> list:
        if self._nodes is None:
            self._nodes = parse_nodes(self.read('scontrol', '-o', 'show', 'node'), self.c.gpu_model)
            if not self._nodes:
                raise Halt('scontrol 没有给出节点')
        return self._nodes

    def jobs(self) -> set:
        """有作业在跑或排队的用户。全空时拿节点状态对一下，节点在用却看不到作业的，是没有权限看，不是没有作业"""
        if self._jobs is None:
            text = self.read('squeue', '-h', '-a', '-o', '%u', empty_ok=True)
            self._jobs = {x.strip().lower() for x in text.splitlines() if x.strip()}
            if not self._jobs and any(re.search(r'ALLOC|MIX|COMPLETING', n['state']) for n in self.nodes()):
                raise Halt('节点在用，却读不到任何作业')
        return self._jobs

    def where(self, *more) -> list:
        return [*more, f'account={self.c.account}', *([f'cluster={self.c.cluster}'] if self.c.cluster else [])]

    def read_assoc(self):
        text = self.read('sacctmgr', '-n', '-P', 'show', 'assoc', 'where', *self.where(), 'format=Cluster,User,QOS,DefaultQOS')
        out, clusters, own = {}, set(), False
        for line in text.splitlines():
            f = line.strip().split('|')
            if len(f) != 4:
                raise Halt('关联清单的格式不对')
            clusters.add(f[0])
            if not f[1]:
                own = True     # 账户自己那一行
                continue
            a = out.setdefault(f[1].lower(), {'qos': [], 'default': set()})
            a['qos'].append({q.lower() for q in f[2].split(',') if q})
            a['default'].add(f[3].lower())
        if not own or not out:
            raise Halt('关联清单不完整')
        if len(clusters) > 1:
            raise Halt('有不止一个集群，先在配置里写明 cluster')
        self.assoc = out

    def read_qos(self) -> dict:
        out = {}
        for line in self.read('sacctmgr', '-n', '-P', 'show', 'qos', 'format=Name,Flags,GrpTRESMins,GrpTRES').splitlines():
            f = line.strip().split('|')
            if len(f) != 4:
                raise Halt('QOS 清单的格式不对')
            num = lambda v: int(v) if v and v.isdigit() else None
            out[f[0].lower()] = {'nodecay': 'nodecay' in f[1].lower().split(','), 'minutes': num(tres(f[2]).get('gres/gpu')), 'cap': num(tres(f[3]).get('gres/gpu'))}
        return out

    def login(self, user) -> bool:
        """本机有没有这个普通用户"""
        p = self._run([f'{self.c.bin}/getent', 'passwd', user])
        if p.returncode == 2:
            return False
        f = p.stdout.strip().split(':')
        if p.returncode != 0 or len(f) != 7 or f[0] != user or not f[2].isdigit():
            raise Halt(f'查不了本机用户 {user}')
        return int(f[2]) >= 1000 and int(f[2]) != 65534

    def allowed(self, user) -> bool:
        return bool(USER.fullmatch(user)) and user not in RESERVED and user not in self.c.protect

    # ---- 1 节点 ----
    def do_nodes(self):
        if self.due('nodes'):
            n = self.nodes()
            self.r['nodes'], self.marks['nodes'] = n, time.time()
        if self._nodes:
            self.state['n_nodes'] = len(self._nodes)
        self.r['counts']['nodes'] = self.state.get('n_nodes', 0)

    # ---- 2 开通申请 ----
    def add_assoc(self, user) -> str:
        why = self.sacctmgr('add', 'user', f'name={user}', *self.where())
        self.read_assoc()
        return '' if user in self.assoc else (why or '加了以后没有读到')

    def do_requests(self):
        for q in self.o['requests']:
            u, key = str(q.get('user', '')), str(q.get('key', ''))
            if not self.allowed(u) or not KEY.fullmatch(key):
                if self.act:
                    self.r['requests'].append({'id': q['id'], 'ok': False, 'note': '用户名是系统保留的，或公钥格式不对'})
                else:
                    self.item('reserved', **({'user': u} if USER.fullmatch(u) else {}))
                continue
            if not self.act:
                self.plan('open', user=u)
                continue
            p = self._run([self.c.sudo, '-n', self.c.helper, u], stdin=key + '\n')
            if p.returncode in (10, 11):
                self.r['requests'].append({'id': q['id'], 'ok': False, 'note': '用户名在集群上已被占用，请换一个' if p.returncode == 10 else '用户名是系统保留的，或公钥格式不对'})
                continue
            if p.returncode != 0:
                self.error(f'开账号 {u}：助手脚本出错（{p.returncode}）{last_line(p.stderr)}')   # 申请留着，下一轮再试
                continue
            why = '' if u in self.assoc else self.add_assoc(u)
            if why:
                self.error(f'开账号 {u}：加进账户没有成，{why}')
                continue
            self.r['requests'].append({'id': q['id'], 'ok': True})
            self.done('open', user=u)
            self.opened.add(u)

    # ---- 3 停用、名单外的、补关联、报用户清单 ----
    def do_users(self):
        keep, closes = self.o['keep'], {}
        for q in self.o['closes']:
            closes.setdefault(str(q.get('user', '')), []).append(q['id'])
        asked = self.opened | {str(q.get('user', '')) for q in self.o['requests']}      # 正在开通的，这一轮没办完也不当作名单外的
        gone = [u for u in sorted(self.assoc) if u not in keep and u not in asked and u not in self.c.protect and USER.fullmatch(u)]
        self.skip, stop = set(gone), None      # 要移除的人，名单那一步不再碰：还有作业的整个不动
        if len(gone) > MASS_MIN and len(gone) > MASS_RATIO * len(self.assoc) and not self.allow_mass:
            stop = f'这一次要从账户移除 {len(gone)} 人（共 {len(self.assoc)} 人），超过两成，没有动。核对名单无误后，在集群上加 --allow-mass-remove 跑一次'
            gone = []
        for u in gone:
            if u in self.jobs():
                self.item('busy', user=u)
            elif not self.act:
                self.plan('remove', user=u)
            else:
                why = self.sacctmgr('remove', 'user', 'where', f'name={u}', *self.where())
                self.read_assoc()
                if u in self.assoc:
                    self.error(f'移除关联 {u}：{why or "办了以后还在"}')
                else:
                    self.done('remove', user=u)
        if self.act:
            for u, ids in closes.items():
                note = '账号已由在用成员重新登记，保留关联' if u in keep else None
                if u in self.c.protect:
                    self.error(f'停用单 {u}：这是受保护的用户，没有动')
                elif note or u not in self.assoc:
                    self.r['closes'] += [{'id': i, 'ok': True, 'note': note or '已从账户移除关联，Linux 账号和数据保留'} for i in ids]
        for u, ok in sorted(keep.items()):
            if u in self.assoc or not ok or u in self.c.protect:
                continue
            if not self.allowed(u) or not self.login(u):
                self.item('no_login', user=u)
            elif not self.act:
                self.plan('add', user=u)
            else:
                why = self.add_assoc(u)
                self.error(f'加进账户 {u}：{why}') if why else self.done('add', user=u)
        self.r['counts']['users'] = len(self.assoc)
        if self.due('users'):
            mail = read_emails(self.c.emails) if self.c.emails else {}
            self.r['users'] = [{'username': u, 'assoc': True, **({'email': mail[u]} if u in mail else {})} for u in sorted(self.assoc) if USER.fullmatch(u) and u not in self.c.protect]
            self.marks['users'] = time.time()
        if stop:
            raise Halt(stop)

    # ---- 4 用量 ----
    def sacct(self, units, start_ago: int, end_ago: int) -> dict:
        names = [u['qos'] for u in units if u['qos'] in self.qos]
        if not names or start_ago < 60:
            return {}
        # 用「距现在多少分钟」写起止，不受本机时区影响
        at = lambda secs: f'now-{round(secs / 60)}minutes' if secs >= 30 else 'now'
        text = self.read('sacct', '-a', '-X', '-n', '-P', '--truncate', '-S', at(start_ago), '-E', at(end_ago), '--qos=' + ','.join(names),
                         '-o', 'JobID,QOS,AllocTRES,ElapsedRaw', empty_ok=True)
        return parse_usage(text, max(60, start_ago - end_ago + 60))

    def usage_of(self, units, which: str, report: bool):
        ago = int(time.time()) - self.o['period_at']
        cur = which == 'used_cur'
        got = self.sacct(units, ago if cur else ago + 14 * 86400, 0 if cur else ago)
        if not got and any(u[which] > 0 for u in units):
            raise Halt('sacct 一个作业也没有给出，而正则这边这一期已有用量，当作没读到')
        for u in units:
            if u['qos'] not in self.qos:
                continue
            h = round(got.get(u['qos'], 0.0), 2)
            if h < u[which] and gap(h, u[which]):
                self.item('usage_drop', project=u['id'], a=h, b=u[which])
                continue
            self.used[u['id']] += h - u[which]
            if report and self.act:
                self.r['usage'].append({'project': u['id'], 'period': self.o['period' if cur else 'prev'], 'hours': h})
            elif report and gap(h, u[which]):
                self.plan('usage', project=u['id'], a=round(u[which], 2), b=h)

    def do_usage(self):
        final = self.state.get('final') != self.o['prev']     # 换期后把上一期再报一次定稿
        if not self.due('usage') and not final:
            self.r['items'] += self.state.get('usage_items', [])
            return
        n = len(self.r['items'])
        self.usage_of(self.o['units'], 'used_cur', True)
        self.fresh = True
        self.marks.update(usage=time.time(), usage_items=self.r['items'][n:])
        if final:       # 放在后面：上一期一时读不到，不耽误报本期
            self.usage_of(self.o['units'], 'used_prev', True)
            self.marks.update(final=self.o['prev'], usage_items=self.r['items'][n:])

    # ---- 5 额度 ----
    def do_quota(self):
        counters = parse_counters(self.read('scontrol', '-o', 'show', 'assoc_mgr', 'flags=qos'))
        if not counters:
            raise Halt('读不到 QOS 的用量计数')
        for u in self.o['bad']:
            q = str(u.get('qos')).lower()
            self.held.add(q)
            self.item('name', project=u['id'])
        for u in self.o['units']:
            if u['active']:
                if not self.step(u['qos'], lambda u=u: self.one_quota(u, counters)):
                    self.held.add(u['qos'])      # 没看清的单元停手，名单也照原样

    def hold(self, u, kind, need, **f):
        self.held.add(u['qos'])
        self.item(kind, project=u['id'], **f)
        if need and self.act:
            self.r['acks'].append({'project': u['id'], 'hours': u['minutes'] / 60, 'ok': False, 'note': HOLD_NOTE[kind]})

    def one_quota(self, u, counters):
        q, now, want = u['qos'], self.qos.get(u['qos']), (u['minutes'], u['cap'])
        used = self.used[u['id']]
        if now is None:
            if used > HOUR_GAP:
                return self.hold(u, 'missing', True, b=round(used, 2))
            if u['minutes'] == 0:
                self.held.add(q)      # 还没换过卡时，没有 QOS，也没有名单可挂
                return None
        else:
            need = (now['minutes'], now['cap']) != want
            if not now['nodecay']:
                return self.hold(u, 'decay', need)
            c = counters.get(q)
            if c is None or c['minutes'] is None:
                return self.hold(u, 'unread', need)
            count, slack = c['minutes'] / 60, c['gpus'] * LAG_MINUTES / 60
            if gap(count, used, slack) and not self.fresh:
                # 用量每 5 分钟才报一次，先现算这个单元的再比
                self.usage_of([u], 'used_cur', False)
                used = self.used[u['id']]
            if gap(count, used, slack):
                return self.hold(u, 'rebuilt' if count < 0.1 else 'count', need, a=round(count, 2), b=round(used, 2))
            if need and (now['minutes'] is None or u['minutes'] < now['minutes']) and u['minutes'] / 60 < u['used'] and gap(u['minutes'] / 60, u['used']):
                return self.hold(u, 'target', need, a=round(u['minutes'] / 60, 2), b=round(u['used'], 2))
            if not need:
                self.sound[q] = u
                return None
        old = now or {'minutes': None, 'cap': None}
        rows = []
        if now is None or old['minutes'] != u['minutes']:
            rows.append(('new' if now is None else 'quota', {'project': u['id'], 'b': round(u['minutes'] / 60, 2), **({} if old['minutes'] is None else {'a': round(old['minutes'] / 60, 2)})}))
        if now is not None and old['cap'] != u['cap']:
            rows.append(('cap', {'project': u['id'], 'b': u['cap'], **({} if old['cap'] is None else {'a': old['cap']})}))
        if not self.act:
            for k, f in rows:
                self.plan(k, **f)
            self.sound[q] = u
            return None
        why = self.sacctmgr('add', 'qos', f'name={q}') if now is None else ''
        why = self.sacctmgr('modify', 'qos', 'where', f'name={q}', 'set', f'GrpTRESMins=gres/gpu={u["minutes"]}', f'GrpTRES=gres/gpu={u["cap"]}',
                            *(['Flags=NoDecay'] if now is None else [])) or why
        got = self.read_qos().get(q)
        if got and got['nodecay'] and (got['minutes'], got['cap']) == want:
            self.qos[q] = got
            self.sound[q] = u
            for k, f in rows:
                self.done(k, **f)
        else:
            self.held.add(q)
            self.r['acks'].append({'project': u['id'], 'hours': u['minutes'] / 60, 'ok': False, 'note': '改了以后回读不一致'})
            self.error(f'{q}：额度没有改成，{why or "回读不一致"}')
        return None

    # ---- 6 名单 ----
    def do_lists(self):
        want: dict = {}
        self.held |= {u['qos'] for u in self.o['units'] if u['active'] and u['qos'] not in self.sound}     # 没有确认过的一律照原样
        for q, u in self.sound.items():
            for x in u['users']:
                want.setdefault(x, set()).add(q)
        adds, drops, defaults, total = [], [], [], 0
        for x, a in sorted(self.assoc.items()):
            if x in self.c.protect or x in self.skip or not USER.fullmatch(x):
                continue
            every = {q for s in a['qos'] for q in s if q.startswith('unit_')}
            common = set.intersection(*a['qos'])
            total += len(every)
            need = want.get(x, set()) | (every & self.held)       # 停手的单元照原样
            adds += [(x, q) for q in sorted(need - common) if q not in self.held]
            drops += [(x, q) for q in sorted(every - need)]
            only = next(iter(need)) if len(need) == 1 else ''
            other = sorted(d for d in a['default'] if d not in self.c.idle and not d.startswith('unit_'))
            if other:
                if need:
                    self.item('default_other', user=x, note=other[0][:60])      # 别的程序设的（如临时额度），不改
            elif only and only not in self.held and a['default'] != {only}:
                defaults.append((x, only))
            elif not only and any(d.startswith('unit_') for d in a['default']):
                defaults.append((x, ''))
        if len(drops) > MASS_MIN and len(drops) > MASS_RATIO * total and not self.allow_mass:
            for u in self.sound.values():
                self.held.add(u['qos'])
            raise Halt(f'这一次要撤下 {len(drops)} 处名单（共 {total} 处），超过两成，整步没有动。核对无误后，在集群上加 --allow-mass-remove 跑一次')
        by_qos = {u['qos']: u['id'] for u in self.o['units']}
        row = lambda x, q: {'user': x, **({'project': by_qos[q]} if q in by_qos else {'note': q})}
        if not self.act:
            for x, q in adds:
                self.plan('join', **row(x, q))
            for x, q in drops:
                self.plan('leave', **row(x, q))
            for x, q in defaults:
                self.plan('default', **(row(x, q) if q else {'user': x}))
            return
        if not adds and not drops and not defaults:
            return
        edit = lambda x, what: self.sacctmgr('modify', 'user', 'where', f'name={x}', *self.where(), 'set', what)
        whys = {}
        # 先加、再改默认、最后撤：默认 QOS 一直在可用的列表里
        for x, what in [(x, f'QOS+={q}') for x, q in adds] + [(x, f'DefaultQOS={q or -1}') for x, q in defaults] + [(x, f'QOS-={q}') for x, q in drops]:
            if why := edit(x, what):
                whys[x] = why
        self.read_assoc()
        has = lambda x: self.assoc.get(x) or {'qos': [set()], 'default': set()}
        miss = {}
        for kind, rows, ok in (('join', adds, lambda x, q: all(q in s for s in has(x)['qos'])), ('leave', drops, lambda x, q: not any(q in s for s in has(x)['qos'])),
                               ('default', defaults, lambda x, q: has(x)['default'] == {q} if q else not any(d.startswith('unit_') for d in has(x)['default']))):
            for x, q in rows:
                if ok(x, q):
                    self.done(kind, **(row(x, q) if q else {'user': x}))
                    if kind != 'default':
                        self.changed.add(q)
                else:
                    miss.setdefault(x, []).append(q)
        for x, qs in miss.items():
            self.error(f'名单没有改成：{x}，{whys.get(x, "回读不一致")}')
            for q in qs:
                if q in self.sound:
                    self.changed.discard(q)
                    self.r['acks'].append({'project': self.sound[q]['id'], 'hours': self.sound[q]['minutes'] / 60, 'ok': False, 'note': '名单没有改成'})
                    self.held.add(q)

    def go(self) -> dict:
        self.sound, self.changed, self.opened, self.skip = {}, set(), set(), set()
        self.step('节点', self.do_nodes)
        have = self.step('关联清单', self.read_assoc)
        listed = have and self.step('开通申请', self.do_requests)
        # 读不全关联清单的，凡是要按名单动人的都不办
        if have:
            self.step('用户', self.do_users)
        if self.step('QOS 清单', lambda: self.qos.update(self.read_qos())):
            self.step('用量', self.do_usage)
            if self.step('额度', self.do_quota) and have:
                self.step('名单', self.do_lists)
        if self.act:
            self.r['acks'] += [{'project': u['id'], 'hours': u['minutes'] / 60, 'ok': True, 'changed': q in self.changed} for q, u in self.sound.items() if q not in self.held]
        self.r['counts']['units'] = sum(1 for u in self.o['units'] if u['active'])
        return {'mode': 'on' if self.act else 'shadow', 'write': self.act, 'full': True, **self.r}


HOLD_NOTE = {'missing': '集群上没有这个 QOS，而正则已有用量，疑似被删掉。没有动', 'decay': 'QOS 上没有 NoDecay，计数会衰减。没有动', 'unread': '读不到 QOS 的用量计数。没有动',
             'rebuilt': '集群计数是 0，而正则已有用量，疑似重建或清过计数。没有动', 'count': '集群计数和正则的已用对不上。没有动', 'target': '正则给的总额度低于已用。没有动'}


def last_line(t: str) -> str:
    lines = [x.strip() for x in t.splitlines() if x.strip()]
    return lines[-1][:160] if lines else ''


# ---------- 状态文件：只记上次各步的时间，丢了也只是多报一次 ----------
def load_state(path) -> dict:
    try:
        with open(path, encoding='utf-8') as f:
            v = json.load(f)
        return v if isinstance(v, dict) else {}
    except (OSError, ValueError):
        return {}


def save_state(path, state):
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(state, f, ensure_ascii=False)
    os.replace(tmp, path)


def show(rep: dict, order: dict):
    names = {u['id']: u['qos'] for u in order['units'] + order['bad']}
    for title, k in (('准备做', 'plan'), ('对不上、停手的', 'items')):
        print(f'{title}：{len(rep[k])} 项')
        for v in rep[k]:
            print('  ', ' '.join(str(x) for x in (v['kind'], names.get(v.get('project'), ''), v.get('user', ''), f"{v.get('a', '')} → {v['b']}" if 'b' in v else '', v.get('note', '')) if x))
    print(f"没办成：{len(rep['errors'])} 项")
    for v in rep['errors']:
        print('  ', v)
    print('读到', json.dumps(rep['counts'], ensure_ascii=False))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description='GPU 集群和正则的同步，跑一轮就退出')
    ap.add_argument('--config', default='/etc/clain-cluster-sync/config.ini')
    ap.add_argument('--once', action='store_true', help='跑一轮（不写也是跑一轮，由 systemd 定时器每分钟叫一次）')
    ap.add_argument('--dry-run', action='store_true', help='只取单、只读集群，把准备做的打印出来，不改集群，也不报回')
    ap.add_argument('--allow-mass-remove', action='store_true', help='这一轮允许一次撤掉两成以上的名单，核对过再用')
    a = ap.parse_args(argv)
    os.umask(0o077)
    try:
        cfg = Config(a.config)
        portal = Portal(cfg.url, read_token(cfg.token_file))
        lock = open(os.path.join(cfg.state_dir, 'lock'), 'w')   # noqa: SIM115 进程结束时放开
    except (Halt, OSError, KeyError, ValueError) as e:
        log('配置有问题：', e)
        return 2
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        log('上一轮还没跑完，这一轮不跑')
        return 0
    path = os.path.join(cfg.state_dir, 'state.json')
    state = load_state(path)
    try:
        raw = portal.post('/api/cluster/take', {'write': cfg.write})
        if raw.get('mode') == 'off':
            log('正则的方式是「关」，没有单子')
            return 0
        act = raw.get('mode') == 'on' and cfg.write and not a.dry_run
        if not act and not a.dry_run and time.time() - state.get('shadow', 0) < cfg.every['shadow'] * 60 - 20:
            return 0     # 试看不必每分钟都读一遍集群
        order = None
        try:
            order = check_order(raw)
        except Halt as e:
            if not a.dry_run:
                portal.post('/api/cluster/report', {'mode': 'on' if act else 'shadow', 'write': False, 'full': False, 'errors': [f'取单：{e}，这一轮什么都没有动']})
            raise
        rnd = Round(cfg, order, dict(state), act, a.allow_mass_remove)
        rep = rnd.go()
        if a.dry_run:
            show(rep, order)
            return 0
        out = portal.post('/api/cluster/report', rep)
    except Halt as e:
        log('这一轮没有办成：', e)
        return 1
    for e in out.get('errors') or []:
        log('正则没有收下：', str(e)[:300])
    # 报成了才记时间；正则没收下的下一轮重报
    if not out.get('errors'):
        state.update(rnd.marks if act else {'shadow': time.time()})
        if 'n_nodes' in rnd.state:
            state['n_nodes'] = rnd.state['n_nodes']
        save_state(path, state)
    log(f"一轮办完：{'改动' if act else '试看，准备做'} {len(rep['done' if act else 'plan'])} 项，对不上 {len(rep['items'])} 项，没办成 {len(rep['errors'])} 项")
    return 0


if __name__ == '__main__':
    sys.exit(main())
