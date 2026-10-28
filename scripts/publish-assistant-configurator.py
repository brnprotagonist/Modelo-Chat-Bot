"""Task-scoped OCI rollout. Run remotely; never print runtime credentials."""

import json
import os
from pathlib import Path
import secrets
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request

ROOT = Path('/home/ubuntu/pulso')
CONFIG = Path('/home/ubuntu/.config/pulso/runtime.env')
CURRENT = ROOT / 'current'
release_name = ('20261028-assistant-publication-280' if '--publication' in sys.argv else
                '20261028-assistant-alignment-280' if '--alignment' in sys.argv else
                '20261028-assistant-context-280' if '--sales-context' in sys.argv else
                '20261028-assistant-real-ai-280' if '--ai-only' in sys.argv else
                '20261027-assistant-studio-theme-280' if '--studio-theme' in sys.argv else
                '20261027-assistant-studio-280' if '--studio' in sys.argv else
                '20261027-configurator-276-final' if '--final' in sys.argv else '20261027-configurator-276')
RELEASE = ROOT / 'releases' / release_name
BACKUP = CONFIG.with_name('runtime.env.pre-' + release_name)
REPORT = ROOT / (release_name + '-restore.json' if any(flag in sys.argv for flag in ['--studio', '--studio-theme', '--ai-only', '--sales-context', '--alignment', '--publication']) else 'configurator-276-restore.json')
env = dict(item.split('=', 1) for item in subprocess.check_output(
    ['bash', '-lc', 'set -a; . /home/ubuntu/.config/pulso/runtime.env; env -0']
).decode().split('\0') if '=' in item)
env['PATH'] = '/home/ubuntu/.local/bin:' + env.get('PATH', '')


def run(args, cwd=RELEASE, timeout=600):
    result = subprocess.run(args, cwd=cwd, env=env, capture_output=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError('Command failed: ' + args[0] + ' (output withheld; inspect protected log)')
    return result.stdout.decode()


def link(target):
    staging = ROOT / 'current.configurator-next'
    if staging.exists() or staging.is_symlink():
        raise RuntimeError('Unexpected staging link')
    staging.symlink_to(target)
    staging.replace(CURRENT)


def ready():
    for _ in range(45):
        try:
            with urllib.request.urlopen('http://127.0.0.1:3000/readiness', timeout=3) as response:
                if response.status == 200:
                    return True
        except Exception:
            pass
        time.sleep(1)
    return False


def inspect():
    print(json.dumps({'release': str(CURRENT.resolve()), 'flags': {
        key: env.get(key) for key in ['ASSISTANT_DRAFT_ENABLED', 'ASSISTANT_CATALOG_ENABLED',
        'ASSISTANT_PUBLISH_ENABLED', 'ASSISTANT_CONFIGURATOR_ENABLED', 'AI_GATEWAY_MODEL',
        'SALES_AGENT_RUNTIME', 'SALES_WORKER_ENABLED']},
        'gatewayCredentialPresent': bool(env.get('AI_GATEWAY_API_KEY'))}))
    print(run(['pnpm', 'exec', 'tsx', '--eval', "import {Pool} from 'pg'; const p=new Pool({connectionString:process.env.DATABASE_URL}); (async()=>{try { await p.query('BEGIN READ ONLY'); console.log(JSON.stringify((await p.query(\"select t.slug, count(m.auth_subject) filter(where m.is_active and m.role='OWNER')::int as owners from tenants t left join memberships m on m.tenant_id=t.id group by t.slug order by t.slug\")).rows)); await p.query('ROLLBACK'); }finally{await p.end()}})()"], cwd=CURRENT.resolve()))


def prepare():
    run(['pnpm', 'install', '--frozen-lockfile'])
    run(['pnpm', '--filter', '@pulso/eve-agent', 'build'])
    # Preserve the deployed startup contract; Eve emits .output on Linux.
    eve_dist = RELEASE / 'apps/eve-agent/dist'
    if not eve_dist.exists():
        eve_dist.symlink_to('.output')
    env['VITE_API_BASE_URL'] = 'https://pulsoadm.dashblock.fun'
    run(['pnpm', '--filter', '@pulso/web', 'build'])
    print(json.dumps({'stage': 'prepared', 'release': RELEASE.name}))


def backup():
    container = 'pulso-configurator-276-restore'
    env['POSTGRES_PASSWORD'] = secrets.token_hex(24)
    dump_dir = Path(tempfile.mkdtemp(prefix='configurator-276-', dir=ROOT))
    dump_dir.chmod(0o700)
    try:
        run(['docker', 'run', '--rm', '-d', '--name', container, '--memory', '512m',
             '--cpus', '1', '--tmpfs', '/var/lib/postgresql', '-p', '127.0.0.1:55434:5432',
             '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=pulso_restore', 'postgres:18-alpine'])
        for _ in range(30):
            result = subprocess.run(['docker', 'exec', container, 'pg_isready', '-U', 'postgres'],
                                    capture_output=True)
            if result.returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError('Restore database unavailable')
        # Preserve a private independent dump as well as the canonical restoration proof.
        from urllib.parse import urlparse, unquote, parse_qs
        url = urlparse(env['DATABASE_URL'])
        env['PGPASSWORD'] = unquote(url.password)
        env['PGSSLMODE'] = parse_qs(url.query).get('sslmode', ['require'])[0]
        args = ['-h', url.hostname, '-p', str(url.port or 5432), '-U', unquote(url.username),
                '-d', url.path.lstrip('/')]
        run(['docker', 'run', '--rm', '--user', str(os.getuid()) + ':' + str(os.getgid()), '--network', 'host', '-e', 'PGPASSWORD', '-e', 'PGSSLMODE',
             '-v', str(dump_dir) + ':/backup', 'postgres:18-alpine', 'pg_dump', *args,
             '--format=custom', '--file=/backup/before.dump'])
        (dump_dir / 'before.dump').chmod(0o600)
        env['BACKUP_RESTORE_TARGET_DATABASE_URL'] = (
            'postgresql://postgres:' + env['POSTGRES_PASSWORD'] + '@127.0.0.1:55434/pulso_restore?sslmode=disable')
        env['BACKUP_RESTORE_DOCKER_IMAGE'] = 'postgres:18-alpine'
        env['BACKUP_RESTORE_REPORT_PATH'] = str(REPORT)
        env['CONTROLLED_ENVIRONMENT_NAME'] = 'oci-configurator-276-pre-migration'
        run(['pnpm', 'exec', 'tsx', 'scripts/backup-restore-drill.ts'])
        proof = json.loads(REPORT.read_text())
        source_url = env['DATABASE_URL']
        try:
            env['DATABASE_URL'] = env['BACKUP_RESTORE_TARGET_DATABASE_URL']
            run(['pnpm', 'exec', 'tsx', 'scripts/release-migrate-and-check.ts'])
        finally:
            env['DATABASE_URL'] = source_url
        proof['candidateMigrationOnRestore'] = 'passed'
        REPORT.write_text(json.dumps(proof))
        print(json.dumps({'stage': 'restore_verified', 'proof': proof, 'privateDump': str(dump_dir)}))
    finally:
        subprocess.run(['docker', 'rm', '-f', container], capture_output=True)


def context_smoke():
    import socket
    with socket.socket() as probe:
        probe.bind(('127.0.0.1', 3003))
    candidate_env = {**env, 'HOST': '127.0.0.1', 'NITRO_HOST': '127.0.0.1',
                     'PORT': '3003', 'NITRO_PORT': '3003',
                     'EVE_AGENT_URL': 'http://127.0.0.1:3003'}
    fd, logfile = tempfile.mkstemp(prefix='pulso-context-smoke-')
    child = None
    try:
        with os.fdopen(fd, 'wb') as log:
            child = subprocess.Popen(['node', 'dist/server/index.mjs'],
                                     cwd=RELEASE / 'apps/eve-agent', env=candidate_env,
                                     stdout=log, stderr=log)
            for _ in range(30):
                try:
                    with urllib.request.urlopen('http://127.0.0.1:3003/eve/v1/health', timeout=1) as response:
                        if response.status == 200:
                            break
                except Exception:
                    pass
                time.sleep(1)
            else:
                raise RuntimeError('Candidate Eve not ready')
            smoke_command = (['pnpm', 'exec', 'tsx', 'scripts/smoke-published-assistant.ts', '--tenant-slug', sys.argv[sys.argv.index('--tenant-slug') + 1]]
                             if '--publication' in sys.argv else
                             ['pnpm', 'exec', 'tsx', 'scripts/smoke-assistant-alignment.ts', '--audio-file', sys.argv[sys.argv.index('--audio-file') + 1]]
                             if '--alignment' in sys.argv else ['pnpm', 'exec', 'tsx', 'scripts/smoke-sales-context.ts'])
            result = subprocess.run(smoke_command,
                                    cwd=RELEASE, env=candidate_env, capture_output=True, timeout=120 if '--alignment' in sys.argv else 60)
            output = result.stdout if result.returncode == 0 else result.stderr
            proof = json.loads(output.decode().strip().splitlines()[-1])
            print(json.dumps(proof))
            if result.returncode:
                raise RuntimeError('Context smoke rejected')
    finally:
        if child:
            child.terminate()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        os.unlink(logfile)


def cutover():
    proof = json.loads(REPORT.read_text())
    if proof.get('status') != 'passed' or proof.get('candidateMigrationOnRestore') != 'passed' or time.time() - REPORT.stat().st_mtime > 3600:
        raise RuntimeError('Fresh restore proof required')
    if BACKUP.exists():
        raise RuntimeError('Existing configuration backup: inspect before retry')
    key = (env.get('ASSISTANT_CONFIGURATOR_API_KEY', '') if '--preserve-credential' in sys.argv
           else sys.stdin.read().strip())
    if len(key) < 20 or any(c.isspace() for c in key):
        raise RuntimeError('Explicit configurator credential required')
    if not (RELEASE / 'apps/eve-agent/dist/server/index.mjs').is_file():
        raise RuntimeError('Missing Eve build')
    if not (RELEASE / 'apps/web/dist/index.html').is_file():
        raise RuntimeError('Missing panel build')
    run(['pnpm', 'exec', 'tsx', 'scripts/release-migrate-and-check.ts'])
    old = CURRENT.resolve()
    shutil.copy2(CONFIG, BACKUP)
    BACKUP.chmod(0o600)
    updates = {'ASSISTANT_CONFIGURATOR_ENABLED': 'true', 'ASSISTANT_CONFIGURATOR_API_KEY': key,
               'ASSISTANT_CONFIGURATOR_MODEL': 'openai/gpt-6-luna',
               'ASSISTANT_CONFIGURATOR_BASE_URL': 'https://ai-gateway.vercel.sh/v1',
               'ASSISTANT_CONFIGURATOR_TRANSCRIPTION_MODEL': 'google/gemini-3.5-transcribe'}
    if env.get('ASSISTANT_DRAFT_ENABLED') != 'true':
        raise RuntimeError('Existing draft prerequisite disabled')
    import re
    text = CONFIG.read_text()
    for name, value in updates.items():
        line = 'export ' + name + '=' + shlex.quote(value)
        pattern = r'(?m)^(?:export\s+)?' + name + r'=.*$'
        text = re.sub(pattern, lambda _: line, text) if re.search(pattern, text) else text + '\n' + line + '\n'
    fd, filename = tempfile.mkstemp(dir=CONFIG.parent, prefix='runtime.configurator.')
    try:
        with os.fdopen(fd, 'w') as stream:
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        os.chmod(filename, 0o600)
        os.replace(filename, CONFIG)
        after_raw = subprocess.check_output(['bash', '-lc', 'set -a; . /home/ubuntu/.config/pulso/runtime.env; env -0'])
        after = dict(item.split('=', 1) for item in after_raw.decode().split('\0') if '=' in item)
        invariant_keys = [name for name in env if name not in ['PATH', '_', 'SHLVL'] and not name.startswith('ASSISTANT_CONFIGURATOR_')]
        if any(env[name] != after.get(name) for name in invariant_keys):
            raise RuntimeError('Unexpected unrelated configuration change')
        if CONFIG.stat().st_mode & 0o777 != 0o600:
            raise RuntimeError('Unsafe configuration permissions')
        link(RELEASE)
        run(['systemctl', '--user', 'restart', 'pulso-api.service', 'pulso-panel.service'])
        if not ready():
            raise RuntimeError('Candidate not ready')
        print(json.dumps({'status': 'published', 'release': RELEASE.name, 'previousRelease': old.name}))
    except Exception:
        shutil.copy2(BACKUP, CONFIG)
        link(old)
        run(['systemctl', '--user', 'restart', 'pulso-api.service', 'pulso-panel.service'])
        print(json.dumps({'status': 'rolled_back', 'ready': ready()}))
        raise
    finally:
        if os.path.exists(filename):
            os.unlink(filename)


if __name__ == '__main__':
    try:
        {'inspect': inspect, 'prepare': prepare, 'backup': backup, 'context-smoke': context_smoke, 'cutover': cutover}[sys.argv[1]]()
    except Exception as error:
        print(json.dumps({'status': 'failed', 'errorType': type(error).__name__, 'message': str(error)}))
        sys.exit(1)
