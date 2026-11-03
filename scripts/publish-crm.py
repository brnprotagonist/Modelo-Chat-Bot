"""Authorized CRM rollout on OCI; runtime credentials never leave this process."""

import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import urllib.request

ROOT = Path('/home/ubuntu/pulso')
NAME = '20261103-crm-kanban-interaction-283'
CODE = '932d0e328db1983350d8cbcd094347c73b705085'
RELEASE = ROOT / 'releases' / NAME
CONFIG = Path('/home/ubuntu/.config/pulso/runtime.env')
REPORT = ROOT / (NAME + '-restore.json')
BACKUP = CONFIG.with_name('runtime.env.pre-' + NAME)
PREVIOUS = ROOT / 'releases/20261103-crm-ready-board-283'

# Reuse the already exercised build/backup operations, with a separate CRM target.
legacy = RELEASE / 'scripts/publish-assistant-configurator.py'
namespace = {'__name__': 'pulso_crm_operations', '__file__': str(legacy)}
exec(compile(legacy.read_text(), str(legacy), 'exec'), namespace)
namespace.update(RELEASE=RELEASE, REPORT=REPORT, BACKUP=BACKUP, release_name=NAME)
run, env = namespace['run'], namespace['env']


def recorded_run(args, cwd=RELEASE, timeout=600):
    result = subprocess.run(args, cwd=cwd, env=env, capture_output=True, timeout=timeout)
    if result.returncode:
        path = ROOT / (NAME + '-private-failure.log')
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(descriptor, 'wb') as stream:
            stream.write(result.stdout + b'\n' + result.stderr)
        raise RuntimeError('Operational subprocess failed; details retained in protected log')
    return result.stdout.decode()


namespace['run'] = recorded_run
run = recorded_run


def load_environment():
    raw = subprocess.check_output(
        ['bash', '-lc', 'set -a; . /home/ubuntu/.config/pulso/runtime.env; env -0']
    )
    return dict(item.split('=', 1) for item in raw.decode().split('\0') if '=' in item)


def provenance():
    if (RELEASE / '.pulso-source-commit').read_text().strip() != CODE:
        raise RuntimeError('Unexpected candidate source commit')


def snapshot():
    # No customer content is printed. Fingerprints prove active business data preservation.
    code = """import {Pool} from 'pg';
const pool=new Pool({connectionString:process.env.DATABASE_URL});
try {
 await pool.query('BEGIN READ ONLY');
 await pool.query('SET LOCAL row_security=off');
 const fingerprints={};
 for(const table of ['assistant_profile_active','assistant_profile_versions','assistant_catalog_active','assistant_catalog_versions']) {
  const r=await pool.query("SELECT count(*)::int AS count,md5(COALESCE(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text)::text,'[]')) AS fingerprint FROM "+table+" x");
  fingerprints[table]=r.rows[0];
 }
 const active=await pool.query('SELECT count(*)::int AS count FROM conversation_jobs WHERE processing_generation IS NOT NULL AND lease_until>now()');
 const migrations=await pool.query('SELECT version FROM schema_migrations ORDER BY version');
 await pool.query('ROLLBACK');
 console.log(JSON.stringify({fingerprints,inFlight:active.rows[0].count,migrations:migrations.rows.map(r=>r.version)}));
} finally { await pool.end(); }"""
    return json.loads(run(['node', '--import', 'tsx', '--input-type=module', '--eval', code]).strip().splitlines()[-1])


def inspect():
    provenance()
    flags = {key: env.get(key) for key in [
        'CRM_ENABLED', 'AI_GATEWAY_MODEL', 'SALES_AGENT_RUNTIME', 'SALES_WORKER_ENABLED',
        'ASSISTANT_CONFIGURATOR_MODEL', 'ASSISTANT_CONFIGURATOR_ENABLED',
    ]}
    state = snapshot()
    print(json.dumps({'release': str((ROOT / 'current').resolve()), 'candidate': CODE,
                      'flags': flags, 'inFlight': state['inFlight'], 'migrations': len(state['migrations'])}))


def prepare():
    provenance()
    if shutil.disk_usage(ROOT).free < 2 * 1024 ** 3:
        raise RuntimeError('Insufficient free space for independent release')
    # Legacy function defaults captured its original directory at definition time.
    # Build with an explicit candidate cwd, never in an older release.
    run(['pnpm', 'install', '--frozen-lockfile'], cwd=RELEASE)
    run(['pnpm', '--filter', '@pulso/eve-agent', 'build'], cwd=RELEASE)
    agent = RELEASE / 'apps/eve-agent'
    output = agent / '.output'
    if not (output / 'server/index.mjs').is_file():
        entries = list((agent / '.eve/builds').glob('*/output/server/index.mjs'))
        if len(entries) != 1 or output.exists() or output.is_symlink():
            raise RuntimeError('Missing or ambiguous Eve build output')
        output.symlink_to(entries[0].parent.parent.relative_to(agent))
    distribution = agent / 'dist'
    if not distribution.exists() and not distribution.is_symlink():
        distribution.symlink_to('.output')
    if not (distribution / 'server/index.mjs').is_file():
        raise RuntimeError('Eve startup entry was not produced')
    env['VITE_API_BASE_URL'] = 'https://pulsoadm.dashblock.fun'
    run(['pnpm', '--filter', '@pulso/web', 'build'], cwd=RELEASE)
    if not (RELEASE / 'apps/web/dist/index.html').is_file():
        raise RuntimeError('Panel build was not produced')
    print(json.dumps({'stage': 'prepared', 'release': NAME, 'candidateBuilds': 'verified'}))


def backup():
    provenance()
    container = subprocess.run(['docker', 'inspect', 'pulso-configurator-276-restore'], capture_output=True)
    if container.returncode == 0:
        raise RuntimeError('Existing restore container must be inspected before proceeding')
    namespace['backup']()
    proof = json.loads(REPORT.read_text())
    proof.update(candidateCommit=CODE, configurationSha256=hashlib.sha256(CONFIG.read_bytes()).hexdigest())
    REPORT.write_text(json.dumps(proof))
    REPORT.chmod(0o600)


def verify():
    statuses = {}
    for name, url in {
        'api': 'http://127.0.0.1:3000/health',
        'database': 'http://127.0.0.1:3000/readiness',
        'panel': 'http://127.0.0.1:4173/',
        'eve': 'http://127.0.0.1:3002/eve/v1/health',
    }.items():
        with urllib.request.urlopen(url, timeout=5) as response:
            statuses[name] = response.status
    result = subprocess.run(['systemctl', '--user', 'is-active', 'pulso-api.service',
                             'pulso-panel.service', 'pulso-dashblock-tunnel.service'], capture_output=True)
    if result.returncode or any(code != 200 for code in statuses.values()):
        raise RuntimeError('Post-cutover service verification failed')
    flags = load_environment()
    if flags.get('CRM_ENABLED') != 'true':
        raise RuntimeError('CRM feature is not enabled')
    print(json.dumps({'release': str((ROOT / 'current').resolve()), 'http': statuses,
                      'services': 'active', 'crmEnabled': True}))


def cutover():
    provenance()
    proof = json.loads(REPORT.read_text())
    if proof.get('status') != 'passed' or proof.get('candidateMigrationOnRestore') != 'passed' or proof.get('candidateCommit') != CODE or time.time() - REPORT.stat().st_mtime > 3600:
        raise RuntimeError('Fresh independent restore and candidate migration proof required')
    if hashlib.sha256(CONFIG.read_bytes()).hexdigest() != proof.get('configurationSha256'):
        raise RuntimeError('Runtime configuration changed since backup verification')
    if (ROOT / 'current').resolve() != PREVIOUS or BACKUP.exists():
        raise RuntimeError('Unexpected live release or existing configuration backup')
    if not (RELEASE / 'apps/eve-agent/dist/server/index.mjs').is_file() or not (RELEASE / 'apps/web/dist/index.html').is_file():
        raise RuntimeError('Missing candidate builds')
    before = snapshot()
    if before['inFlight']:
        raise RuntimeError('A sales generation is in flight; wait before restarting')
    if env.get('ASSISTANT_CONFIGURATOR_MODEL') != 'openai/gpt-6-luna':
        raise RuntimeError('Unexpected configurator model; preserve and inspect')
    run(['pnpm', 'exec', 'tsx', 'scripts/release-migrate-and-check.ts'])
    shutil.copy2(CONFIG, BACKUP)
    BACKUP.chmod(0o600)
    pattern = r'(?m)^(?:export\s+)?CRM_ENABLED=.*$'
    text = CONFIG.read_text()
    text = re.sub(pattern, 'export CRM_ENABLED=true', text) if re.search(pattern, text) else text + '\nexport CRM_ENABLED=true\n'
    descriptor, filename = tempfile.mkstemp(dir=CONFIG.parent, prefix='runtime.crm.')
    try:
        with os.fdopen(descriptor, 'w') as stream:
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(filename, 0o600)
        os.replace(filename, CONFIG)
        after = load_environment()
        keys = (set(env) | set(after)) - {'CRM_ENABLED', 'PATH', '_', 'SHLVL'}
        if any(env.get(key) != after.get(key) for key in keys):
            raise RuntimeError('Unexpected unrelated environment change')
        namespace['link'](RELEASE)
        run(['systemctl', '--user', 'restart', 'pulso-api.service', 'pulso-panel.service'])
        if not namespace['ready']():
            raise RuntimeError('Candidate readiness failed')
        verify()
        if before['fingerprints'] != snapshot()['fingerprints']:
            raise RuntimeError('Published business configuration changed during cutover')
        print(json.dumps({'status': 'published', 'release': NAME, 'previousRelease': PREVIOUS.name,
                          'publishedBusinessData': 'preserved', 'models': 'preserved'}))
    except Exception:
        shutil.copy2(BACKUP, CONFIG)
        namespace['link'](PREVIOUS)
        run(['systemctl', '--user', 'restart', 'pulso-api.service', 'pulso-panel.service'])
        print(json.dumps({'status': 'rolled_back', 'ready': namespace['ready']()}))
        raise
    finally:
        if os.path.exists(filename):
            os.unlink(filename)


def seed_demo():
    provenance()
    if (ROOT / 'current').resolve() != RELEASE:
        raise RuntimeError('Demo verification requires the approved release to be active')
    # Owner explicitly requested examples for the Blessing profile shown in the panel.
    # No contact, conversation, AI generation or outbound adapter is created.
    code = """import assert from 'node:assert/strict';
import {Pool} from 'pg';
import {createDatabase} from './packages/database/src/index.ts';
const pool=new Pool({connectionString:process.env.DATABASE_URL});
const db=createDatabase(process.env.DATABASE_URL);
try {
 const targets=await pool.query(`SELECT t.id,t.slug,p.published_by_auth_subject AS actor
 FROM assistant_profile_active a JOIN assistant_profile_versions p ON p.tenant_id=a.tenant_id AND p.version=a.version
 JOIN tenants t ON t.id=a.tenant_id JOIN memberships m ON m.tenant_id=t.id AND m.auth_subject=p.published_by_auth_subject
 WHERE p.assistant_name='Blessing' AND t.operational_status='ACTIVE' AND m.is_active AND m.role='OWNER'`);
 assert.equal(targets.rowCount,1,'A unique owner-approved target is required');
 const target=targets.rows[0];
 const state=async()=> (await pool.query(`SELECT
 (SELECT count(*)::int FROM contacts WHERE tenant_id=$1) AS contacts,
 (SELECT count(*)::int FROM conversations WHERE tenant_id=$1) AS conversations,
 (SELECT count(*)::int FROM messages WHERE tenant_id=$1) AS messages,
 (SELECT count(*)::int FROM conversation_jobs WHERE tenant_id=$1) AS jobs,
 (SELECT md5(COALESCE(jsonb_agg(jsonb_build_array(id,result) ORDER BY id)::text,'[]')) FROM opportunities WHERE tenant_id=$1) AS outcomes`,[target.id])).rows[0];
 const before=await state();
 const {configuration}=await db.initializeCrm(target.actor,target.id);
 const pipeline=configuration.pipelines.find(p=>!p.archived);
 assert.ok(pipeline);
 await db.createCrmDemoCards(target.actor,target.id,pipeline.id);
 let board=await db.getCrmBoard(target.actor,target.id,pipeline.id);
 assert.equal(board.demoCount,5);
 assert.equal(board.demoItems.length,5);
 const card=board.demoItems[0];
 const next=pipeline.stages.find(s=>!s.archived && s.id!==card.stageId);
 if(next) {
  const saved=await db.moveCrmDemoCard(target.actor,target.id,card.id,{revision:card.revision,pipelineId:pipeline.id,stageId:next.id});
  assert.equal(saved.stageId,next.id);
  assert.equal(saved.pipelineId,pipeline.id);
  assert.equal(saved.revision,card.revision+1);
  board=await db.getCrmBoard(target.actor,target.id,pipeline.id);
  const moved=board.demoItems.find(c=>c.id===card.id);
  assert.equal(moved.stageId,next.id);
  await db.moveCrmDemoCard(target.actor,target.id,card.id,{revision:moved.revision,pipelineId:card.pipelineId,stageId:card.stageId});
 }
 assert.deepEqual(await state(),before,'Real business entities must remain unchanged');
 console.log(JSON.stringify({status:'demo-ready',tenant:target.slug,columns:pipeline.stages.filter(s=>!s.archived).length,demoCards:5,persistedMove:Boolean(next),realBusinessEntities:'unchanged',outboundMessages:0,inferenceCalls:0}));
} finally { await db.close(); await pool.end(); }"""
    print(run(['node', '--import', 'tsx', '--input-type=module', '--eval', code]).strip())


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('stage', choices=['inspect', 'prepare', 'backup', 'cutover', 'verify', 'seed_demo'])
    stage = parser.parse_args().stage
    status_file = ROOT / (NAME + '-' + stage + '.status.json')
    status = {'stage': stage, 'status': 'running', 'startedAt': time.time(), 'candidateCommit': CODE}
    status_file.write_text(json.dumps(status))
    status_file.chmod(0o600)
    try:
        with (ROOT / '.assistant-cutover.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            globals()[stage]()
        status.update(status='passed', finishedAt=time.time())
    except Exception as error:
        status.update(status='failed', errorType=type(error).__name__, finishedAt=time.time())
        # Exceptions from providers/processes can include credentials: keep the public message fixed.
        print(json.dumps({'status': 'failed', 'stage': stage, 'errorType': type(error).__name__}))
    status_file.write_text(json.dumps(status))
    raise SystemExit(0 if status['status'] == 'passed' else 1)
