"""同步程序和开账号助手的测试：假的 Slurm 命令（可执行桩）加只在本机监听的假正则，不连任何真机器。只用虚构数据。
运行：python3 -B deploy/cluster/test_cluster_sync.py"""
import base64
import contextlib
import hashlib
import http.server
import importlib.machinery
import importlib.util
import io
import json
import os
import pwd
import stat
import sys
import tempfile
import threading
import time
import types
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))


def load(name, file):
    ldr = importlib.machinery.SourceFileLoader(name, os.path.join(HERE, file))
    mod = importlib.util.module_from_spec(importlib.util.spec_from_loader(name, ldr))
    sys.modules[name] = mod
    ldr.exec_module(mod)
    return mod


S, H = load('clain_sync', 'clain_cluster_sync.py'), load('clain_adduser', 'clain-cluster-adduser')
TOKEN = 'clain_' + 'F' * 43
KEY = 'ssh-ed25519 ' + base64.b64encode(b'\x00\x00\x00\x0bssh-ed25519\x00\x00\x00\x20' + b'k' * 32).decode()
KEY2 = 'ssh-ed25519 ' + base64.b64encode(b'\x00\x00\x00\x0bssh-ed25519\x00\x00\x00\x20' + b'z' * 32).decode()
uid = lambda n: f'00000000-0000-4000-8000-{n:012d}'

# 假的 sacctmgr、scontrol、sacct、squeue、getent、sudo：状态在同目录的 db.json，每次调用记一行 calls.jsonl
STUB = r'''#!%s -I
import json, os, sys
d = os.path.dirname(os.path.abspath(sys.argv[0])); tool, a = os.path.basename(sys.argv[0]), sys.argv[1:]
db = json.load(open(d + '/db.json')); stdin = sys.stdin.read() if tool == 'sudo' else ''
open(d + '/calls.jsonl', 'a').write(json.dumps({'tool': tool, 'argv': a, 'env': sorted(os.environ), 'stdin': stdin}) + '\n')
def save(): json.dump(db, open(d + '/db.json', 'w'))
def val(k): return next((x.split('=', 1)[1] for x in a if x.startswith(k + '=')), None)
for f in db['fail']:
    if f in ' '.join([tool, *a]): print('fake error', file=sys.stderr); sys.exit(1)
for f in db['blank']:
    if f in ' '.join([tool, *a]): sys.exit(0)
if tool == 'getent':
    u = db['passwd'].get(a[1]); print('%%s:x:%%s:%%s::/home/x:/bin/bash' %% (a[1], u, u)) if u else sys.exit(2)
elif tool == 'squeue': print('\n'.join(db['jobs']))
elif tool == 'sudo':
    rc = db['helper'].get(a[2], 0)
    if rc == 0: db['passwd'][a[2]] = 2000; save()
    sys.exit(rc)
elif tool == 'sacct':
    which = 'cur' if val('--qos') is not None and a[a.index('-E') + 1] == 'now' else 'prev'
    want = val('--qos').split(',')
    for i, (q, g, s) in enumerate(db['sacct'][which]):
        if q in want: print('%%d|%%s|cpu=4,gres/gpu=%%d,node=1|%%d' %% (i, q, g, s))
elif tool == 'scontrol' and 'node' in a: print('\n'.join(db['nodes']))
elif tool == 'scontrol':
    for q, v in db['qos'].items():
        if v.get('count') is not None: print('QOS=%%s(9) UsageRaw=1.0 GrpTRES=cpu=N(4),gres/gpu=%%s(%%s) GrpTRESMins=cpu=N(7),mem=N(0),gres/gpu=%%s(%%s) GrpWall=N(1.0)' %% (q, v.get('cap', 'N'), v.get('busy', 0), v.get('minutes', 'N'), v['count']))
elif tool == 'sacctmgr' and 'show' in a and 'qos' in a:
    for q, v in db['qos'].items():
        print('|'.join([q, v.get('flags', ''), 'gres/gpu=%%s' %% v['minutes'] if 'minutes' in v else '', 'gres/gpu=%%s' %% v['cap'] if 'cap' in v else '']))
elif tool == 'sacctmgr' and 'show' in a:
    print('demo||no_gpu|no_gpu')
    for u, v in db['assoc'].items(): print('demo|%%s|%%s|%%s' %% (u, ','.join(v['qos'] or ['no_gpu']), v['default'] or 'no_gpu'))
elif tool == 'sacctmgr':
    assert a[0] == '-i', a
    if db.get('deaf'): sys.exit(0)
    v, o, n = a[1], a[2], val('name')
    if (v, o) == ('add', 'qos'): db['qos'][n] = {'count': 0}
    elif (v, o) == ('add', 'user'): db['assoc'][n] = {'qos': [], 'default': ''}
    elif (v, o) == ('remove', 'user'):
        assert n in db['assoc'] and val('account') == 'demo'; del db['assoc'][n]
    elif (v, o) == ('modify', 'qos'):
        for x in a[a.index('set') + 1:]:
            k, w = x.split('=', 1)
            if k == 'GrpTRESMins': db['qos'][n]['minutes'] = int(w.split('=')[1])
            elif k == 'GrpTRES': db['qos'][n]['cap'] = int(w.split('=')[1])
            elif k == 'Flags': db['qos'][n]['flags'] = w
            else: sys.exit('unexpected ' + x)
    elif (v, o) == ('modify', 'user'):
        assert val('account') == 'demo'; x, u = a[a.index('set') + 1], db['assoc'][n]
        if x.startswith('QOS+='): u['qos'].append(x[5:])
        elif x.startswith('QOS-='):
            assert u['default'] != x[5:], 'default qos must stay in the list'
            u['qos'].remove(x[5:])
        elif x.startswith('DefaultQOS='): u['default'] = '' if x[11:] == '-1' else x[11:]
        else: sys.exit('unexpected ' + x)
    else: sys.exit('unexpected ' + ' '.join(a))
    save()
''' % sys.executable


class FakePortal:
    def __init__(self):
        self.order, self.reports, self.takes, self.auth, self.reply = {}, [], [], [], {'mode': 'on', 'applied': 0, 'errors': []}
        me = self

        class Hd(http.server.BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers['content-length'])))
                me.auth.append(self.headers['authorization'])
                if self.path == '/api/cluster/take':
                    me.takes.append(body); code, out = (200, {'result': me.order}) if me.order is not None else (500, {'error': '服务器错误'})
                elif self.path == '/api/cluster/report':
                    me.reports.append(body); code, out = 200, {'result': me.reply}
                else:
                    code, out = 404, {}
                b = json.dumps(out).encode()
                self.send_response(code); self.send_header('content-length', str(len(b))); self.end_headers(); self.wfile.write(b)

            def log_message(self, *a):
                pass
        self.srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Hd)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.url = f'http://127.0.0.1:{self.srv.server_address[1]}'


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp(); self.bin = self.dir + '/bin'; os.mkdir(self.bin)
        with open(self.bin + '/stub', 'w') as f:
            f.write(STUB)
        os.chmod(self.bin + '/stub', 0o755)
        for t in ('sacctmgr', 'scontrol', 'sacct', 'squeue', 'getent', 'sudo'):
            os.symlink('stub', f'{self.bin}/{t}')
        self.p = FakePortal(); self.addCleanup(self.p.srv.shutdown); self.addCleanup(self.p.srv.server_close)
        with open(self.dir + '/token', 'w') as f:
            f.write(TOKEN + '\n')
        os.chmod(self.dir + '/token', 0o640)
        self.conf()
        now = int(time.time())
        self.unit = lambda n, minutes, users, used=0, **k: {'id': uid(n), 'qos': f'unit_demo_{n}', 'active': True, 'minutes': minutes, 'cap': 16, 'used': used, 'used_cur': used, 'used_prev': 0, 'users': users, **k}
        self.p.order = {'mode': 'on', 'period': '2027-01-04', 'prev': '2026-12-21', 'period_at': now - 3 * 86400, 'now': now,
                        'units': [self.unit(1, 6000, ['ua', 'ub'], 10), self.unit(2, 600, ['ub'])],
                        'keep': [{'user': u, 'ok': True} for u in ('ua', 'ub', 'uc')], 'requests': [], 'closes': []}
        q = lambda m, c: {'flags': 'DenyOnLimit,NoDecay', 'minutes': m, 'cap': 16, 'count': c}
        self.db = {'fail': [], 'blank': [], 'passwd': {'ua': 1001, 'ub': 1002, 'uc': 1003}, 'jobs': [], 'helper': {}, 'sacct': {'cur': [['unit_demo_1', 8, 4500]], 'prev': []},
                   'nodes': ['NodeName=demo01 Arch=x86_64 Gres=gpu:a800:8(S:0-1) State=IDLE ThreadsPerCore=2 Partitions=gpu,debug ', 'NodeName=demo02 Gres=(null) State=DOWN+DRAIN Partitions=cpu Reason=x State=y'],
                   'qos': {'normal': {}, 'no_gpu': {}, 'burst': {}, 'unit_demo_1': q(6000, 600), 'unit_demo_2': q(600, 0)},
                   'assoc': {'ua': {'qos': ['unit_demo_1'], 'default': 'unit_demo_1'}, 'ub': {'qos': ['unit_demo_1', 'unit_demo_2'], 'default': ''}, 'uc': {'qos': [], 'default': ''}}}

    def conf(self, write='yes', **k):
        with open(self.dir + '/config.ini', 'w') as f:
            f.write('[sync]\n' + '\n'.join(f'{a} = {b}' for a, b in {'portal_url': self.p.url, 'token_file': self.dir + '/token', 'local_enable_write': write, 'account': 'demo', 'slurm_bin': self.bin,
                                                                    'sudo': self.bin + '/sudo', 'state_dir': self.dir, **k}.items()))

    def go(self, *args, rc=0, keep_state=False):
        with open(self.bin + '/db.json', 'w') as f:
            json.dump(self.db, f)
        for x in ('calls.jsonl',):
            with contextlib.suppress(FileNotFoundError):
                os.unlink(f'{self.bin}/{x}')
        if not keep_state:
            with contextlib.suppress(FileNotFoundError):
                os.unlink(self.dir + '/state.json')
        self.p.order and self.p.order.update(now=int(time.time()))
        out, err, n = io.StringIO(), io.StringIO(), len(self.p.reports)
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            self.assertEqual(S.main(['--config', self.dir + '/config.ini', *args]), rc, err.getvalue())
        self.out, self.err = out.getvalue(), err.getvalue()
        self.db = json.load(open(self.bin + '/db.json'))
        self.calls = [json.loads(x) for x in open(self.bin + '/calls.jsonl')] if os.path.exists(self.bin + '/calls.jsonl') else []
        self.writes = [' '.join(c['argv'][1:]) for c in self.calls if c['tool'] == 'sacctmgr' and '-i' in c['argv']]
        self.sudos = [c for c in self.calls if c['tool'] == 'sudo']
        return self.p.reports[-1] if len(self.p.reports) > n else None

    kinds = staticmethod(lambda rows: [(v['kind'], v.get('user') or v.get('project', '')[-1:]) for v in rows])


class Sync(Base):
    def test_steady(self):
        r = self.go()
        self.assertEqual((self.writes, self.sudos, r['errors'], r['items'], r['done']), ([], [], [], [], []))
        self.assertEqual((r['mode'], r['write'], r['full'], r['counts']), ('on', True, True, {'nodes': 2, 'units': 2, 'users': 3}))
        self.assertEqual(r['nodes'][0], {'name': 'demo01', 'partitions': ['gpu', 'debug'], 'gpus': 8, 'gpu_model': 'A800', 'state': 'IDLE'})
        self.assertEqual((r['nodes'][1]['gpus'], r['nodes'][1]['gpu_model'], r['nodes'][1]['state']), (0, None, 'DOWN+DRAIN'))
        self.assertEqual([(u['period'], u['hours']) for u in r['usage'] if u['project'] == uid(1)], [('2027-01-04', 10), ('2026-12-21', 0)], '上一期定稿一次，本期照报')
        self.assertEqual([(a['hours'], a['ok'], a['changed']) for a in r['acks']], [(100, True, False), (10, True, False)])
        self.assertEqual(sorted(u['username'] for u in r['users']), ['ua', 'ub', 'uc'])
        sacct = [c['argv'] for c in self.calls if c['tool'] == 'sacct'][-1]
        self.assertRegex(sacct[sacct.index('-S') + 1], r'^now-\d+minutes$'); self.assertIn('--truncate', sacct)
        r = self.go(keep_state=True)      # 一分钟后的下一轮：节点、用户、用量都没到时候
        self.assertNotIn('nodes', r); self.assertNotIn('users', r); self.assertEqual(r['usage'], []); self.assertEqual(r['counts']['nodes'], 2)

    def test_raise_lower_cap(self):
        self.p.order['units'][0]['minutes'] = 9000; self.p.order['units'][1]['minutes'] = 120; self.p.order['units'][1]['cap'] = 8
        r = self.go()
        self.assertEqual(self.writes, ['modify qos where name=unit_demo_1 set GrpTRESMins=gres/gpu=9000 GrpTRES=gres/gpu=16', 'modify qos where name=unit_demo_2 set GrpTRESMins=gres/gpu=120 GrpTRES=gres/gpu=8'])
        self.assertEqual([(d['kind'], d['a'], d['b']) for d in r['done']], [('quota', 100, 150), ('quota', 10, 2), ('cap', 16, 8)])
        self.assertEqual([(a['hours'], a['ok']) for a in r['acks']], [(150, True), (2, True)])
        self.assertEqual(self.db['qos']['unit_demo_1']['count'], 600, '计数不清')
        self.assertFalse(any('RawUsage' in w for w in self.writes))

    def test_write_not_taking(self):
        self.p.order['units'][0]['minutes'] = 9000; self.db['deaf'] = True
        r = self.go()
        self.assertEqual([(a['ok'], a['hours']) for a in r['acks'] if a['project'] == uid(1)], [(False, 150)])
        self.assertEqual(r['done'], []); self.assertIn('回读不一致', r['errors'][0])

    def test_new_qos(self):
        self.p.order['units'].append(self.unit(3, 300, ['uc'])); r = self.go()
        self.assertEqual(self.writes[:2], ['add qos name=unit_demo_3', 'modify qos where name=unit_demo_3 set GrpTRESMins=gres/gpu=300 GrpTRES=gres/gpu=16 Flags=NoDecay'])
        self.assertEqual(self.db['assoc']['uc'], {'qos': ['unit_demo_3'], 'default': 'unit_demo_3'})
        self.assertEqual(self.kinds(r['done']), [('new', '3'), ('join', 'uc'), ('default', 'uc')])
        self.assertEqual([a['changed'] for a in r['acks'] if a['project'] == uid(3)], [True])
        self.p.order['units'].append(self.unit(4, 0, ['uc'])); r = self.go()
        self.assertEqual(self.writes, [], '没换过卡时的不建')

    def test_count_mismatch_holds_one_unit(self):
        self.db['qos']['unit_demo_1']['count'] = 1200; self.db['sacct']['cur'] = [['unit_demo_1', 8, 4500]]
        self.p.order['units'][0].update(minutes=9000, users=['ua']); self.p.order['units'][1].update(minutes=900, users=['ub', 'uc'])
        r = self.go()
        self.assertEqual([(i['kind'], i['a'], i['b']) for i in r['items']], [('count', 20, 10)])
        self.assertEqual([w for w in self.writes if 'unit_demo_1' in w], [], '对不上的单元额度、名单都不动')
        self.assertEqual(self.db['qos']['unit_demo_2']['minutes'], 900, '其余单元照常'); self.assertIn('unit_demo_2', self.db['assoc']['uc']['qos'])
        self.assertEqual([(a['project'][-1], a['ok']) for a in r['acks']], [('1', False), ('2', True)])
        self.assertNotRegex(r['acks'][0]['note'], r'\d', '原因里不带会变的数，免得每轮都算新的一条')

    def test_mismatch_other_kinds(self):
        for change, kind in ((lambda q: q.update(count=0), 'rebuilt'), (lambda q: q.update(flags='DenyOnLimit'), 'decay'), (lambda q: q.update(count=None), 'unread')):
            self.setUp(); change(self.db['qos']['unit_demo_1']); r = self.go()
            self.assertEqual((self.kinds(r['items']), self.writes), ([(kind, '1')], []), kind)
            self.assertEqual([a['project'][-1] for a in r['acks']], ['2'], '额度本来就不用改的，不报「未执行」')
        self.setUp(); del self.db['qos']['unit_demo_1']; r = self.go()
        self.assertEqual(self.kinds(r['items']), [('missing', '1')]); self.assertFalse(any('add qos' in w for w in self.writes), '有用量却没有 QOS 的不自动重建')
        self.setUp(); self.p.order['units'][0]['minutes'] = 0; r = self.go()
        self.assertEqual((self.kinds(r['items']), self.writes), ([('target', '1')], []), '总额度低于已用的不照办')

    def test_running_jobs_lag(self):
        # 正则那边 5 分钟前报的 10 卡时，sacct 现算 12：先现算再比；计数比 sacct 慢几分钟的，按在用卡数放宽
        self.db['sacct']['cur'] = [['unit_demo_1', 16, 3600]]; self.db['qos']['unit_demo_1'].update(count=850, busy=16)
        self.assertEqual(self.go()['items'], [])
        state = json.load(open(self.dir + '/state.json')); self.assertEqual(state['final'], '2026-12-21')
        self.assertEqual(self.go(keep_state=True)['items'], [], '没到报用量的时候，也先现算再比')
        self.db['qos']['unit_demo_1']['count'] = 300; self.assertEqual(self.kinds(self.go()['items']), [('count', '1')])

    def test_lists(self):
        self.p.order['units'][0]['users'] = ['ub', 'uc']; r = self.go()
        self.assertEqual(self.db['assoc'], {'ua': {'qos': [], 'default': ''}, 'ub': {'qos': ['unit_demo_1', 'unit_demo_2'], 'default': ''}, 'uc': {'qos': ['unit_demo_1'], 'default': 'unit_demo_1'}})
        self.assertEqual(sorted(self.kinds(r['done'])), [('default', 'ua'), ('default', 'uc'), ('join', 'uc'), ('leave', 'ua')])
        self.assertEqual([a['changed'] for a in r['acks']], [True, False]); self.assertEqual(r['errors'], [])
        for w in self.writes:
            self.assertIn('account=demo', w)
        # 从两个单元变成一个：默认跟着换；结束的单元把人撤下来
        self.p.order['units'][1].update(active=False, users=[]); r = self.go()
        self.assertEqual(self.db['assoc']['ub'], {'qos': ['unit_demo_1'], 'default': 'unit_demo_1'}); self.assertNotIn(uid(2), [a['project'] for a in r['acks']], '结束的单元不动额度')

    def test_foreign_qos_untouched(self):
        self.db['assoc']['ua'] = {'qos': ['unit_demo_1', 'burst'], 'default': 'burst'}; self.db['assoc']['uc'] = {'qos': ['normal'], 'default': 'normal'}
        self.p.order['units'][1]['users'] = ['ub', 'uc', 'ua']; r = self.go()
        self.assertEqual(self.db['assoc']['ua'], {'qos': ['unit_demo_1', 'burst', 'unit_demo_2'], 'default': 'burst'}, '别的程序设的默认不改，burst 不撤')
        self.assertEqual([(i['kind'], i['user'], i['note']) for i in r['items']], [('default_other', 'ua', 'burst')])
        self.assertEqual(self.db['assoc']['uc'], {'qos': ['normal', 'unit_demo_2'], 'default': 'unit_demo_2'})
        self.assertFalse(any('burst' in w or 'normal' in w for w in self.writes))
        self.p.order['units'][0]['users'] = ['ub']; self.p.order['units'][1]['users'] = ['ub', 'uc']; self.go()
        self.assertEqual(self.db['assoc']['ua'], {'qos': ['burst'], 'default': 'burst'}, '撤下研究单元的，burst 照留')

    def test_mass_leave_stops(self):
        for i in range(8):
            self.db['assoc'][f'x{i}'] = {'qos': ['unit_demo_2'], 'default': 'unit_demo_2'}; self.p.order['keep'].append({'user': f'x{i}', 'ok': True})
        self.p.order['units'][1]['users'] = ['ub', 'uc']; r = self.go()
        self.assertEqual(self.writes, [], '整步停手，连加人也不做'); self.assertIn('超过两成', r['errors'][0]); self.assertEqual(r['acks'], [])
        r = self.go('--allow-mass-remove'); self.assertEqual(r['errors'], []); self.assertEqual(self.db['assoc']['x0'], {'qos': [], 'default': ''})

    def test_remove_users(self):
        for i in range(10):
            self.db['assoc'][f'x{i}'] = {'qos': [], 'default': ''}
        self.db['assoc'].update(clainsync={'qos': [], 'default': ''}, root={'qos': [], 'default': ''}); self.p.order['keep'] += [{'user': f'x{i}', 'ok': False} for i in range(8)]
        self.p.order['closes'] = [{'id': uid(91), 'user': 'x8'}, {'id': uid(92), 'user': 'x9'}, {'id': uid(93), 'user': 'never'}, {'id': uid(94), 'user': 'ua'}, {'id': uid(95), 'user': 'root'}]
        self.db['jobs'] = ['x9', 'x9', 'ua']; r = self.go()
        self.assertEqual(self.writes, ['remove user where name=x8 account=demo'], '有作业的先不动，root 和 clainsync 不动')
        self.assertEqual(self.kinds(r['items']), [('busy', 'x9')]); self.assertEqual([c['id'][-2:] for c in r['closes']], ['91', '93', '94']); self.assertIn('保留关联', r['closes'][2]['note'])
        self.assertNotIn('root', [u['username'] for u in r['users']])
        # 还有作业的整个不动：名单也不撤
        self.db['assoc']['x9'] = {'qos': ['unit_demo_2'], 'default': 'unit_demo_2'}; self.db['jobs'] = ['x9']; self.go(); self.assertEqual(self.writes, [])
        self.db['assoc']['x9'] = {'qos': [], 'default': ''}
        # 节点在用却看不到作业：不移除
        self.db['jobs'] = []; self.db['nodes'][0] = self.db['nodes'][0].replace('IDLE', 'MIXED'); r = self.go()
        self.assertEqual(self.writes, []); self.assertIn('读不到任何作业', r['errors'][0])

    def test_mass_remove_stops(self):
        for i in range(6):
            self.db['assoc'][f'x{i}'] = {'qos': [], 'default': ''}
        self.p.order['closes'] = [{'id': uid(91), 'user': 'x1'}]; r = self.go()
        self.assertEqual((self.writes, r['closes']), ([], [])); self.assertIn('超过两成', r['errors'][0])

    def test_add_back(self):
        del self.db['assoc']['uc']; del self.db['assoc']['ua']; del self.db['passwd']['ua']; self.p.order['keep'].append({'user': 'pend', 'ok': False}); r = self.go()
        self.assertEqual(self.writes, ['add user name=uc account=demo'], '已核对、本机有账号的加回来；待核对的不加'); self.assertEqual(self.kinds(r['items']), [('no_login', 'ua')])

    def test_blank_or_failed_output(self):
        for what in ('sacctmgr -n -P show assoc', 'sacctmgr -n -P show qos', 'scontrol -o show assoc_mgr', 'scontrol -o show node', 'sacct -a'):
            for how in ('blank', 'fail'):
                self.setUp(); self.db[how] = [what]; self.p.order['units'][0].update(minutes=9000, users=[]); self.p.order['keep'] = self.p.order['keep'][1:]
                r = self.go()
                self.assertTrue(r['errors'], what + how)
                if 'assoc_mgr' in what or 'show qos' in what:
                    self.assertFalse([w for w in self.writes if 'QOS' in w or 'qos' in w], what + how)
                if what.endswith('show assoc'):      # 额度不靠关联清单，照常；名单和用户都不动
                    self.assertFalse([w for w in self.writes if 'user' in w], what + how); self.assertNotIn('users', r)
                if what == 'sacct -a':
                    self.assertEqual([x for x in r['usage'] if x['period'] == '2027-01-04'], [], '不把没读到报成 0')

    def test_overused_and_emails(self):
        # 已经用超的单元：不用改额度时名单照常，再换的卡时照加
        self.p.order['units'][0].update(minutes=480, users=['ua', 'ub', 'uc']); self.db['qos']['unit_demo_1']['minutes'] = 480; r = self.go()
        self.assertEqual(r['items'], []); self.assertIn('unit_demo_1', self.db['assoc']['uc']['qos'])
        self.p.order['units'][0]['minutes'] = 540; r = self.go(); self.assertEqual((r['items'], self.db['qos']['unit_demo_1']['minutes']), ([], 540))
        with open(self.dir + '/mail', 'w') as f:
            f.write('# 虚构\nua ua@example.com\nbad line here\n')
        os.chmod(self.dir + '/mail', 0o644); self.conf(emails_file=self.dir + '/mail'); r = self.go(); self.assertEqual([u.get('email') for u in r['users']], ['ua@example.com', None, None])
        os.chmod(self.dir + '/mail', 0o666); r = self.go(); self.assertNotIn('users', r); self.assertIn('邮箱登记文件', r['errors'][0])

    def test_pending_request_not_removed(self):
        self.db['assoc']['newbie'] = {'qos': [], 'default': ''}; self.db['helper'] = {'newbie': 1}; self.p.order['requests'] = [{'id': uid(81), 'user': 'newbie', 'key': KEY}]
        self.go(); self.assertEqual(self.writes, [], '开通到一半的不当作名单外的')

    def test_bad_order(self):
        for change in (lambda o: o.update(units=[]), lambda o: o.update(keep=[]), lambda o: o.pop('closes'), lambda o: o.update(period_at=0), lambda o: o['keep'].append({'user': 'a;b', 'ok': True})):
            self.setUp(); change(self.p.order); r = self.go(rc=1)
            self.assertEqual((self.calls, r['write'], r['full']), ([], False, False)); self.assertTrue(r['errors'])
        self.setUp(); self.p.order = None; self.assertIsNone(self.go(rc=1)); self.assertEqual(self.calls, [], '取单失败什么都不动')
        self.setUp(); self.p.order = {'mode': 'off'}; self.assertIsNone(self.go()); self.assertEqual(self.calls, [])
        # 一个单元的 QOS 名不对：只有它停手
        self.setUp(); self.p.order['units'][1]['qos'] = 'normal'; r = self.go(); self.assertEqual(self.kinds(r['items']), [('name', '2')])

    def test_usage_drop(self):
        self.p.order['units'][0].update(used=50, used_cur=50); self.db['qos']['unit_demo_1']['count'] = 3000; r = self.go()
        self.assertEqual(self.kinds(r['items']), [('usage_drop', '1')]); self.assertNotIn((uid(1), '2027-01-04'), [(u['project'], u['period']) for u in r['usage']])
        self.assertEqual(self.kinds(self.go(keep_state=True)['items']), [('usage_drop', '1')], '不到报用量的那几轮也照样列着')

    def test_shadow_writes_nothing(self):
        def busy():
            self.setUp(); self.p.order['units'][0].update(minutes=9000, users=['ub', 'uc']); self.p.order['units'].append(self.unit(3, 60, [])); self.db['assoc']['old'] = {'qos': [], 'default': ''}
            self.p.order['requests'] = [{'id': uid(81), 'user': 'newbie', 'key': KEY}]; self.p.order['closes'] = [{'id': uid(91), 'user': 'old'}]
        for how in ('portal', 'local', 'dry'):
            busy(); before = json.dumps(self.db)
            if how == 'portal': self.p.order['mode'] = 'shadow'
            if how == 'local': self.conf('no')
            r = self.go(*(['--dry-run'] if how == 'dry' else []))
            self.assertEqual((self.writes, self.sudos, json.dumps(self.db)), ([], [], before), how)
            if how == 'dry':
                self.assertIsNone(r); self.assertIn('quota unit_demo_1 100.0 → 150.0', self.out); self.assertFalse(os.path.exists(self.dir + '/state.json')); continue
            self.assertEqual((r['mode'], r['write'], r['full'], r['requests'], r['closes'], r['usage'], r['acks'], r['done']), ('shadow', False, True, [], [], [], [], []))
            self.assertEqual(sorted(self.kinds(r['plan'])), sorted([('open', 'newbie'), ('remove', 'old'), ('quota', '1'), ('new', '3'), ('join', 'uc'), ('leave', 'ua'), ('default', 'uc'), ('default', 'ua')]))
        self.assertEqual(self.p.takes[-1], {'write': True})
        self.setUp(); self.conf('no'); self.go(); self.assertEqual(self.p.takes, [{'write': False}]); self.assertIsNone(self.go(keep_state=True), '试看 5 分钟一次')

    def test_requests(self):
        self.p.order['requests'] = [{'id': uid(81), 'user': 'newbie', 'key': KEY}, {'id': uid(82), 'user': 'taken', 'key': KEY}, {'id': uid(83), 'user': 'flaky', 'key': KEY}, {'id': uid(84), 'user': 'root', 'key': KEY},
                                    {'id': uid(85), 'user': 'x; rm -rf /', 'key': KEY}, {'id': uid(86), 'user': '-o', 'key': KEY}, {'id': uid(87), 'user': 'okay', 'key': 'command="x" ' + KEY}, {'id': uid(88), 'user': 'okay', 'key': KEY + '\n' + KEY2}]
        self.db['helper'] = {'taken': 10, 'flaky': 1}; r = self.go()
        self.assertEqual([(c['argv'][-1], c['stdin']) for c in self.sudos], [(u, KEY + '\n') for u in ('newbie', 'taken', 'flaky')], '公钥走标准输入，不进参数')
        self.assertEqual([c['argv'][:2] for c in self.sudos], [['-n', '/usr/local/sbin/clain-cluster-adduser']] * 3)
        self.assertEqual([(q['id'][-2:], q['ok']) for q in r['requests']], [('81', True), ('82', False), ('84', False), ('85', False), ('86', False), ('87', False), ('88', False)])
        self.assertIn('flaky', r['errors'][0]); self.assertEqual(self.writes, ['add user name=newbie account=demo'], '刚开的不因为不在名单里又被移除')
        self.assertIn('newbie', [u['username'] for u in r['users']])

    def test_token_stays_private(self):
        self.p.order['units'][0]['minutes'] = 9000; self.db['fail'] = ['scontrol -o show node']; self.go()
        self.assertEqual(set(self.p.auth), {'Bearer ' + TOKEN})
        everything = self.out + self.err + json.dumps(self.calls) + json.dumps(self.p.reports) + open(self.dir + '/state.json').read()
        self.assertNotIn(TOKEN, everything); self.assertEqual({tuple(c['env']) for c in self.calls if sys.platform != 'darwin'} - {('LC_ALL', 'PATH')}, set())
        self.p.order = None; self.go(rc=1); self.assertNotIn(TOKEN, self.err)
        os.chmod(self.dir + '/token', 0o644); self.go(rc=2); self.assertIn('640', self.err)

    def test_lock_and_report_failure(self):
        import fcntl
        with open(self.dir + '/lock', 'w') as f:
            fcntl.flock(f, fcntl.LOCK_EX); self.assertIsNone(self.go()); self.assertEqual(self.p.takes, [], '上一轮没跑完的不重入')
        self.p.reply = {'mode': 'on', 'applied': 0, 'errors': ['用户清单：虚构']}; self.go(); self.assertFalse(os.path.exists(self.dir + '/state.json'), '正则没收下的，下一轮重报')


class AddUser(unittest.TestCase):
    def setUp(self):
        self.root = os.path.realpath(tempfile.mkdtemp()); self.users = {}; self.made = []
        os.mkdir(self.root + '/home')
        H.HOME, H.MARKS = self.root + '/home', self.root + '/marks'
        H.account = self.users.get; H.group = lambda n: n if n == 'staffgrp' else None
        me = os.getuid(); self.assertGreater(me, 0) if sys.platform == 'darwin' else None
        H.MIN_UID = 0 if me == 0 else min(1000, me)

        def useradd(argv, **k):
            self.made.append(argv); n = argv[-1]; os.mkdir(f'{H.HOME}/{n}'); self.users[n] = self.pw(n)
            return types.SimpleNamespace(returncode=0, stderr='')
        H.subprocess = types.SimpleNamespace(run=useradd, DEVNULL=None)

    def pw(self, n, u=None):
        return pwd.struct_passwd((n, 'x', os.getuid() if u is None else u, os.getgid(), '', f'{H.HOME}/{n}', '/bin/bash'))

    def refuse(self, code, name, key=KEY):
        with self.assertRaises(H.Refuse) as e:
            H.run(name, key.encode() if isinstance(key, str) else key)
        self.assertEqual(e.exception.code, code, e.exception)

    def test_create_and_repeat(self):
        self.assertEqual(H.run('newbie', (KEY + '\n').encode()), '建好了')
        f = f'{H.HOME}/newbie/.ssh/authorized_keys'
        self.assertEqual((open(f).read(), stat.S_IMODE(os.stat(f).st_mode), stat.S_IMODE(os.stat(os.path.dirname(f)).st_mode)), (KEY + '\n', 0o600, 0o700))
        self.assertEqual(self.made, [[H.USERADD, '-m', '-s', '/bin/bash', '--', 'newbie']])
        self.assertEqual(H.run('newbie', KEY.encode()), '已经有了，公钥一致'); self.assertEqual(len(self.made), 1)
        self.refuse(10, 'newbie', KEY2); self.assertEqual(open(f).read(), KEY + '\n', '已有的账号不动')
        self.assertEqual(os.listdir(H.MARKS), ['.lock'])

    def test_resume_half_done(self):
        real, H.write_key = H.write_key, lambda *a: (_ for _ in ()).throw(OSError(5, 'x'))
        try:
            with self.assertRaises(OSError): H.run('newbie', KEY.encode())
        finally: H.write_key = real
        self.refuse(10, 'newbie', KEY2); self.assertEqual(H.run('newbie', KEY.encode()), '建好了', '上次建到一半的接着写公钥')

    def test_refuse(self):
        for n in ('root', 'slurm', 'clainsync', 'A', '1a', '-x', 'a b', 'a;id', '../x', 'a\n', '', 'a' * 33):
            self.refuse(11, n)
        for k in ('', 'ssh-ed25519', KEY + ' note', 'command="id" ' + KEY, KEY + '\n' + KEY2, 'ssh-rsa ' + KEY.split()[1], 'ssh-ed25519 !!!!', 'ssh-dss ' + KEY.split()[1], b'\xff\xfe', KEY + 'A' * 5000):
            self.refuse(11, 'okay', k)
        self.refuse(11, 'staffgrp'); os.mkdir(H.HOME + '/left'); self.refuse(10, 'left')
        H.MIN_UID = 10 ** 6; self.users['svc'] = self.pw('svc'); self.refuse(11, 'svc')
        self.assertEqual(self.made, [])

    def test_symlinks(self):
        # 已有账号把 .ssh 或 authorized_keys 指到别处：不跟过去，当作公钥不一致
        outside = self.root + '/outside'; os.mkdir(outside); open(outside + '/authorized_keys', 'w').write(KEY + '\n')
        os.mkdir(H.HOME + '/sly'); self.users['sly'] = self.pw('sly'); os.symlink(outside, H.HOME + '/sly/.ssh'); self.refuse(10, 'sly')
        os.unlink(H.HOME + '/sly/.ssh'); os.mkdir(H.HOME + '/sly/.ssh'); os.symlink(outside + '/authorized_keys', H.HOME + '/sly/.ssh/authorized_keys'); self.refuse(10, 'sly')
        os.symlink(outside, H.HOME + '/sly2'); self.users['sly2'] = self.pw('sly2')
        with self.assertRaises(OSError): H.write_key(self.users['sly2'], KEY)
        os.mkdir(H.HOME + '/sly3'); self.users['sly3'] = self.pw('sly3'); os.symlink(outside, H.HOME + '/sly3/.ssh')
        with self.assertRaises(OSError): H.write_key(self.users['sly3'], KEY)
        self.assertEqual(os.listdir(outside), ['authorized_keys'])


class Files(unittest.TestCase):
    def test_unit_and_sudoers(self):
        body = [x for x in open(HERE + '/clain-cluster-sync.service') if not x.startswith('#')]
        for k in ('NoNewPrivileges', 'ProtectSystem', 'ProtectHome', 'RestrictAddressFamilies', 'LockPersonality', 'SystemCallFilter', 'PrivateDevices', 'ProtectKernel'):
            self.assertFalse(any(k in x for x in body), k + ' 会让 sudo 用不了')
        rules = [x.strip() for x in open(HERE + '/sudoers.clain-cluster-sync') if x.startswith('clainsync')]
        self.assertEqual(rules, ['clainsync ALL=(root) NOPASSWD: /usr/local/sbin/clain-cluster-adduser'])
        self.assertIn('\nlocal_enable_write = no\n', open(HERE + '/config.ini.example').read())
        for line in open(HERE + '/SHA256SUMS'):
            want, name = line.split(); self.assertEqual(hashlib.sha256(open(f'{HERE}/{name}', 'rb').read()).hexdigest(), want, name + ' 改过了，重跑 mksums.sh')
        self.assertNotIn('shell=True', open(HERE + '/clain_cluster_sync.py').read() + open(HERE + '/clain-cluster-adduser').read())


if __name__ == '__main__':
    unittest.main(warnings='ignore')
