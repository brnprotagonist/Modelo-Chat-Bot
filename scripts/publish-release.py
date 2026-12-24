#!/usr/bin/env python3
"""Publicação de uma release na VM OCI, dentro do layout auditado da #311.

Etapas, nesta ordem:
  seed      (root)   cria /opt/pulso/releases/<task> para o ubuntu extrair o código.
  prepare   (ubuntu) extrai o git archive do commit, instala com lockfile congelado e compila.
  seal      (root)   passa a release para root, tira escrita e grava o manifesto dos arquivos.
  rehearse  (root)   restaura uma cópia do banco de produção num PostgreSQL 18 descartável,
                     aplica as migrations da release, prova o papel restrito e sobe a release
                     nova e a atual contra a cópia, com workers desligados.
  cutover   (root)   backup novo, filas drenadas, para a API, migra produção, troca os links,
                     sobe os serviços e confere a saúde; falha depois da troca volta o link.
  verify    (root)   repete as provas da produção.

Nenhuma etapa lê ou escreve dados de terceiros na VM. Erros de banco ficam em arquivos 600.
"""
import argparse, fcntl, hashlib, json, os, re, secrets, shutil, subprocess, sys, tarfile, time
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path('/opt/pulso')
CONFIG = Path('/etc/pulso')
# O pulsozap.online só entra na conferência pública quando o operador já pôs
# DNS + túnel no ar e criou este marcador (passos 1-2 de
# docs/engineering/dominio-pulsozap.md, antes da release). Sem ele, as
# checagens do domínio novo são puladas com aviso; o rollback nunca as exige.
NEW_DOMAIN_MARKER = CONFIG / 'new-domain-live'
HOME = Path('/home/ubuntu/pulso')
DRILL_PORT = '65439'
NODE = ROOT / 'toolchain/bin/node'
PNPM = ROOT / 'toolchain/bin/pnpm'
ROOT_ENV = {'HOME': '/root', 'PATH': '/opt/pulso/toolchain/bin:/usr/sbin:/usr/bin:/bin', 'LANG': 'C.UTF-8'}
UBUNTU_ENV = {'HOME': '/home/ubuntu', 'PATH': '/home/ubuntu/.local/bin:/usr/local/bin:/usr/bin:/bin',
              # API relativa à mesma origem: um build serve o host antigo na raiz
              # e o pulsozap.online em /painel (ver ops/systemd/pulso-panel.service).
              'LANG': 'C.UTF-8', 'VITE_API_BASE_URL': '',
              # Site key pública do widget Turnstile "Pulso painel" (#373); a secret fica no runtime.env.
              'VITE_TURNSTILE_SITE_KEY': '0x4AAAAAAGLIUCj-1Be4365w'}
PROTECTED_ROUTES = ['/api/me', '/api/conversations', '/api/crm/board']
TASK = ''
WORK = HOME
PHASE = 'unknown'
# O Neon grava a opção de coluna pg_attver, que o PostgreSQL comum recusa. O pg_restore cria a tabela
# e aplica essas opções no mesmo bloco, então a tabela inteira some da cópia do ensaio.
NEON_ATTVER = re.compile(rb'^ALTER TABLE ONLY \S+ ALTER COLUMN \S+ SET \(pg_attver=\d+\);\n', re.M)


def write_json(path, value, mode=0o600):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name('.' + path.name + '.tmp')
    descriptor = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    with os.fdopen(descriptor, 'w', encoding='utf-8') as stream:
        json.dump(value, stream, indent=2)
        stream.write('\n')
        stream.flush()
        os.fsync(stream.fileno())
    os.chmod(temp, mode)
    os.replace(temp, path)


def run(args, cwd, environment, timeout=900, stdin=None):
    result = subprocess.run(args, cwd=cwd, env=environment, capture_output=True, timeout=timeout, stdin=stdin)
    if result.returncode:
        log = WORK / ('private-' + PHASE + '-failure.log')
        descriptor = os.open(log, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(descriptor, 'wb') as stream:
            stream.write(' '.join(map(str, args[:3])).encode() + b'\n' + result.stdout[-20000:] + b'\n' + result.stderr[-20000:])
        raise RuntimeError('OPERATIONAL_COMMAND_FAILED')
    return result.stdout.decode('utf-8', errors='replace')


def require_root():
    if os.geteuid() != 0:
        raise RuntimeError('ROOT_REQUIRED')


def release_path():
    return ROOT / 'releases' / TASK


def response(url, timeout=3):
    for attempt in range(3):
        result = subprocess.run(['curl', '--silent', '--show-error', '--connect-timeout', str(min(timeout, 3)),
                                 '--max-time', str(timeout), '--write-out', '\n%{http_code}', url],
                                capture_output=True, timeout=timeout + 3)
        if result.returncode == 0:
            body, code = result.stdout.rsplit(b'\n', 1)
            return int(code), body
        if attempt < 2:
            time.sleep(.3)
    raise OSError('HTTP_TRANSPORT_FAILED')


def wait_ready(port, seconds=90):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            code, body = response('http://127.0.0.1:' + str(port) + '/readiness')
            if code == 200:
                return json.loads(body)
        except (OSError, ValueError):
            pass
        time.sleep(.5)
    raise RuntimeError('APPLICATION_NOT_READY')


def atomic_link(path, target):
    if path.exists() and not path.is_symlink():
        raise RuntimeError('NON_SYMLINK_POINTER')
    temp = path.with_name('.' + path.name + '-' + TASK + '.tmp')
    if temp.exists() or temp.is_symlink():
        temp.unlink()
    temp.symlink_to(target)
    os.replace(temp, path)


def env_file(path, values):
    for key, value in values.items():
        if not key.replace('_', '').isalnum() or any(c in value for c in '\x00\n\r'):
            raise RuntimeError('ENV_VALUE_FORMAT')
    text = ''.join(key + '="' + value.replace('\\', '\\\\').replace('"', '\\"') + '"\n'
                   for key, value in sorted(values.items()))
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, 'w') as stream:
        stream.write(text)


def tracked_files(release):
    manifest = json.loads((WORK / 'source-files.json').read_text())
    return manifest['files']


def artifact_fingerprint(release):
    digest = hashlib.sha256()
    for folder in ['apps/web/dist', 'apps/eve-agent/.output']:
        root = release / folder
        files = sorted(path for path in root.rglob('*') if path.is_file())
        if not files:
            raise RuntimeError('MISSING_ARTIFACT')
        for path in files:
            if not path.resolve().is_relative_to(release):
                raise RuntimeError('ARTIFACT_SCOPE')
            digest.update(str(path.relative_to(release)).encode())
            digest.update(path.read_bytes())
    return digest.hexdigest()


def verify_sealed(release, commit):
    manifest = json.loads((WORK / 'sealed-manifest.json').read_text())
    if manifest['commit'] != commit or (release / '.pulso-source-commit').read_text().strip() != commit:
        raise RuntimeError('RELEASE_PROVENANCE')
    for name, expected in manifest['files'].items():
        path = release / name
        if Path(name).is_absolute() or '..' in Path(name).parts or path.is_symlink():
            raise RuntimeError('SOURCE_FILE_SCOPE')
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise RuntimeError('FROZEN_SOURCE_CHANGED')
    if artifact_fingerprint(release) != manifest['artifactSha256']:
        raise RuntimeError('FROZEN_ARTIFACT_CHANGED')


# --- seed / prepare / seal -------------------------------------------------------------

def seed():
    require_root()
    release = release_path()
    if release.exists() or release.is_symlink():
        raise RuntimeError('RELEASE_EXISTS')
    import pwd
    ubuntu = pwd.getpwnam('ubuntu')
    release.mkdir(mode=0o755)
    os.chown(release, ubuntu.pw_uid, ubuntu.pw_gid)
    os.chown(WORK, ubuntu.pw_uid, ubuntu.pw_gid)
    WORK.chmod(0o700)
    print(json.dumps({'status': 'seeded', 'release': str(release)}))


def prepare(commit):
    if os.geteuid() == 0:
        raise RuntimeError('UBUNTU_REQUIRED')
    release = release_path()
    archive = WORK / 'source.tar'
    if any(release.iterdir()):
        raise RuntimeError('RELEASE_NOT_EMPTY')
    with tarfile.open(archive) as source:
        names = []
        for member in source.getmembers():
            if member.issym() or member.islnk() or Path(member.name).is_absolute() or '..' in Path(member.name).parts:
                raise RuntimeError('ARCHIVE_SCOPE')
            if member.isfile():
                names.append(member.name)
        source.extractall(release, filter='data')
    files = {name: hashlib.sha256((release / name).read_bytes()).hexdigest() for name in sorted(names)}
    write_json(WORK / 'source-files.json', {'commit': commit, 'files': files})
    (release / '.pulso-source-commit').write_text(commit + '\n')
    if run(['node', '--version'], release, UBUNTU_ENV).strip() != 'v26.9.0':
        raise RuntimeError('NODE_VERSION')
    run(['pnpm', 'install', '--frozen-lockfile', '--package-import-method', 'copy'], release, UBUNTU_ENV)
    run(['pnpm', '--filter', '@pulso/eve-agent', 'build'], release, UBUNTU_ENV)
    agent = release / 'apps/eve-agent'
    output = agent / '.output'
    if not (output / 'server/index.mjs').is_file():
        entries = list((agent / '.eve/builds').glob('*/output/server/index.mjs'))
        if len(entries) != 1 or output.exists() or output.is_symlink():
            raise RuntimeError('AMBIGUOUS_EVE_BUILD')
        output.symlink_to(entries[0].parent.parent.relative_to(agent))
    distribution = agent / 'dist'
    if not distribution.exists() and not distribution.is_symlink():
        distribution.symlink_to('.output')
    if not (distribution / 'server/index.mjs').is_file():
        raise RuntimeError('MISSING_EVE_BUILD')
    run(['pnpm', '--filter', '@pulso/web', 'build'], release, UBUNTU_ENV)
    if not (release / 'apps/web/dist/index.html').is_file():
        raise RuntimeError('MISSING_PANEL_BUILD')
    (agent / '.eve/.workflow-data').mkdir(mode=0o755, exist_ok=True)
    report = {'status': 'prepared', 'commit': commit, 'release': release.name, 'files': len(files),
              'panelIndexSha256': hashlib.sha256((release / 'apps/web/dist/index.html').read_bytes()).hexdigest()}
    write_json(WORK / 'prepare.json', report)
    print(json.dumps(report))


def seal(commit):
    require_root()
    release = release_path()
    source = json.loads((WORK / 'source-files.json').read_text())
    if source['commit'] != commit or (release / '.pulso-source-commit').read_text().strip() != commit:
        raise RuntimeError('RELEASE_PROVENANCE')
    for base, folders, files in os.walk(release, followlinks=False):
        for path in [Path(base), *[Path(base) / x for x in folders + files]]:
            if path.is_symlink():
                if not path.resolve().is_relative_to(release):
                    raise RuntimeError('EXTERNAL_ARTIFACT_SYMLINK')
                os.lchown(path, 0, 0)
                continue
            os.chown(path, 0, 0)
            path.chmod(os.stat(path).st_mode & 0o7755)
    for name, expected in source['files'].items():
        if hashlib.sha256((release / name).read_bytes()).hexdigest() != expected:
            raise RuntimeError('FROZEN_SOURCE_CHANGED')
    manifest = {'commit': commit, 'files': source['files'], 'artifactSha256': artifact_fingerprint(release),
                'sealedAt': time.time()}
    write_json(WORK / 'sealed-manifest.json', manifest)
    print(json.dumps({'status': 'sealed', 'commit': commit, 'files': len(source['files']),
                      'artifactSha256': manifest['artifactSha256']}))


# --- rehearse -----------------------------------------------------------------------------

def docker(args, timeout=900, stdin=None):
    return run(['docker', *args], ROOT, ROOT_ENV, timeout=timeout, stdin=stdin)


def unpooled(url):
    parsed = urlparse(url)
    if parsed.hostname and parsed.hostname.endswith('.neon.tech'):
        url = url.replace('-pooler.', '.', 1)
    return url


def drill_counts(container, password):
    # verify-audit-database.ts clone adds one synthetic tenant and contact for the isolation probe.
    sql = ("SELECT json_build_object("
           "'contacts',(SELECT count(*) FROM contacts WHERE tenant_id<>'b3110000-0000-4000-8000-000000000001'),"
           "'conversations',(SELECT count(*) FROM conversations),"
           "'messages',(SELECT count(*) FROM messages),"
           "'opportunities',(SELECT count(*) FROM opportunities),"
           "'quote_requests',(SELECT count(*) FROM quote_requests),"
           "'payment_verifications',(SELECT count(*) FROM payment_verifications),"
           "'tenants',(SELECT count(*) FROM tenants),"
           "'migrations',(SELECT count(*) FROM schema_migrations))")
    out = docker(['exec', '-e', 'PGPASSWORD=' + password, container, 'psql', '-U', 'postgres', '-d', 'pulso',
                  '-tAc', sql], timeout=60)
    return json.loads(out.strip())


def drill_scalar(container, password, sql):
    return docker(['exec', '-e', 'PGPASSWORD=' + password, container, 'psql', '-U', 'postgres', '-d', 'pulso',
                   '-tAc', sql], timeout=60).strip()


def probe(release, database_url, label):
    port = '3005'
    unit = 'pulso-release-probe'
    envpath = CONFIG / ('probe-' + TASK + '.env')
    original = json.loads((CONFIG / 'administration.json').read_text())['originalRuntime']
    values = {
        'NODE_ENV': 'production', 'HOST': '127.0.0.1', 'PORT': port, 'DATABASE_URL': database_url,
        'NEON_AUTH_BASE_URL': original['NEON_AUTH_BASE_URL'], 'NEON_AUTH_COOKIE_SECRET': 'ops-probe-' + 'a' * 64,
        'WEB_ORIGIN': 'https://pulsozap.online', 'META_APP_SECRET': 'ops-probe',
        'META_WEBHOOK_VERIFY_TOKEN': 'ops-probe', 'SALES_WORKER_ENABLED': 'false',
        'ASSISTANT_SIMULATION_ENABLED': 'false', 'ASSISTANT_CONFIGURATOR_ENABLED': 'false',
        'ASSISTANT_DRAFT_ENABLED': 'false', 'ASSISTANT_CATALOG_ENABLED': 'false', 'CRM_ENABLED': 'true',
        'SALES_AGENT_RUNTIME': 'eve', 'ALLOW_AGENTIC_SALES_RUNTIME': '1', 'EVE_AGENT_URL': 'http://127.0.0.1:3006',
        'EVE_AGENT_BASIC_PASSWORD': 'ops-probe-' + 'b' * 32, 'BACKUP_STATUS_FILE': '/var/lib/pulso-backup/status.json',
        'HOME': '/var/lib/pulso-api', 'XDG_CACHE_HOME': '/var/cache/pulso-api',
        'PATH': '/opt/pulso/toolchain/bin:/usr/local/bin:/usr/bin:/bin',
    }
    env_file(envpath, values)
    if subprocess.run(['systemctl', 'is-active', unit], capture_output=True).returncode == 0:
        raise RuntimeError('PROBE_ALREADY_RUNNING')
    subprocess.run(['systemctl', 'reset-failed', unit], capture_output=True)
    workflow = release / 'apps/eve-agent/.eve/.workflow-data'
    properties = ['User=pulso-api', 'Group=pulso-api', 'EnvironmentFile=' + str(envpath),
                  'WorkingDirectory=' + str(release), 'NoNewPrivileges=true', 'ProtectSystem=strict',
                  'ProtectHome=true', 'PrivateTmp=true', 'CapabilityBoundingSet=',
                  'BindPaths=/var/lib/pulso-api/probe-eve-workflow:' + str(workflow),
                  'ReadWritePaths=/var/lib/pulso-api /var/cache/pulso-api ' + str(workflow),
                  'KillMode=control-group', 'TimeoutStopSec=30']
    args = ['systemd-run', '--unit=' + unit, '--collect']
    for value in properties:
        args += ['--property=' + value]
    args += [str(PNPM), 'start:production']
    try:
        run(args, release, ROOT_ENV)
        ready = wait_ready(port)
        if response('http://127.0.0.1:3006/eve/v1/health')[0] != 200:
            raise RuntimeError('EVE_PROBE_FAILED')
        routes = PROTECTED_ROUTES if label == 'candidate' else ['/api/me', '/api/conversations']
        for route in routes:
            if response('http://127.0.0.1:' + port + route)[0] != 401:
                raise RuntimeError('UNAUTHENTICATED_ROUTE')
        return {'status': 'passed', 'release': release.name, 'readiness': ready.get('status', 'ok'),
                'eve': 200, 'protectedRoutes': 401}
    finally:
        subprocess.run(['systemctl', 'stop', unit], capture_output=True, timeout=40)
        envpath.unlink(missing_ok=True)


def rehearse(commit):
    require_root()
    release = release_path()
    verify_sealed(release, commit)
    current = (ROOT / 'current').resolve()
    container = 'pulso-release-drill-' + TASK
    password = secrets.token_hex(24)
    dump = WORK / 'private-drill.dump'
    runtime_file = WORK / 'private-drill-runtime-role.json'
    runtime_file.unlink(missing_ok=True)
    admin = json.loads((CONFIG / 'administration.json').read_text())
    source = unpooled(admin['migrationDatabaseUrl'])
    subprocess.run(['docker', 'rm', '-f', container], capture_output=True)
    result = {'commit': commit, 'currentRelease': current.name}
    try:
        docker(['run', '-d', '--name', container, '-e', 'POSTGRES_PASSWORD=' + password, '-e', 'POSTGRES_DB=pulso',
                '-p', '127.0.0.1:' + DRILL_PORT + ':5432', 'postgres:18-alpine'], timeout=120)
        deadline = time.monotonic() + 60
        while subprocess.run(['docker', 'exec', container, 'pg_isready', '-U', 'postgres', '-d', 'pulso'],
                             capture_output=True).returncode:
            if time.monotonic() > deadline:
                raise RuntimeError('DRILL_DATABASE_NOT_READY')
            time.sleep(1)
        time.sleep(2)
        descriptor = os.open(dump, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(descriptor, 'wb') as stream:
            dumped = subprocess.run(['docker', 'run', '--rm', '--network', 'host', 'postgres:18-alpine', 'pg_dump',
                                     '--format=custom', '--no-owner', '--no-privileges', '--dbname', source],
                                    stdout=stream, stderr=subprocess.PIPE, timeout=900)
        if dumped.returncode:
            raise RuntimeError('PRODUCTION_DUMP_FAILED')
        with open(dump, 'rb') as stream:
            script = subprocess.run(['docker', 'exec', '-i', container, 'pg_restore', '--no-owner',
                                     '--no-privileges', '-f', '-'], stdin=stream, capture_output=True, timeout=900)
        if script.returncode:
            raise RuntimeError('DRILL_DUMP_TO_SQL_FAILED')
        result['neonAttverOptionsDropped'] = len(NEON_ATTVER.findall(script.stdout))
        restored = subprocess.run(['docker', 'exec', '-i', '-e', 'PGPASSWORD=' + password, container,
                                   'psql', '-q', '-U', 'postgres', '-d', 'pulso'],
                                  input=NEON_ATTVER.sub(b'', script.stdout), capture_output=True, timeout=900)
        before = drill_counts(container, password)
        result['before'] = before
        result['restoreWarnings'] = restored.returncode != 0 or b'ERROR' in restored.stderr
        human_before = int(drill_scalar(container, password,
                                        "SELECT count(*) FROM conversations WHERE control_state='HUMAN_ACTIVE'"))
        takeover_migration_pending = not int(drill_scalar(
            container, password, "SELECT count(*) FROM schema_migrations WHERE version='0036_contact_stage'"))
        plain_receipts = ("SELECT count(*) FROM actionable_pendencies WHERE status='OPEN' "
                          "AND kind='PAYMENT_VERIFICATION' AND target_type='CONVERSATION'")
        plain_receipts_before = int(drill_scalar(container, password, plain_receipts))
        config = WORK / 'private-drill-database.json'
        write_json(config, {'databaseUrl': 'postgresql://postgres:' + password + '@127.0.0.1:' + DRILL_PORT + '/pulso',
                            'runtimeFile': str(runtime_file), 'reportFile': str(WORK / 'private-drill-database-report.json')})
        run([str(NODE), '--import', 'tsx', 'scripts/verify-audit-database.ts', 'clone'], release,
            {**ROOT_ENV, 'PULSO_AUDIT_DATABASE_CONFIG': str(config)}, timeout=300)
        after = drill_counts(container, password)
        result['after'] = after
        expected = len(list((release / 'packages/database/migrations').glob('*.sql')))
        if after['migrations'] != expected:
            raise RuntimeError('DRILL_MIGRATIONS')
        # Migration 0081 turns each plain receipt pendency into one payment verification.
        converted = plain_receipts_before - int(drill_scalar(container, password, plain_receipts))
        before['payment_verifications'] += converted
        for table in ['contacts', 'conversations', 'messages', 'opportunities', 'quote_requests',
                      'payment_verifications']:
            if after[table] != before[table]:
                raise RuntimeError('DRILL_ROW_COUNT_' + table.upper())
        stages = drill_scalar(container, password,
                              "SELECT COALESCE(json_object_agg(stage,n),'{}') FROM "
                              "(SELECT stage,count(*) n FROM contacts GROUP BY stage) s")
        result['contactStages'] = json.loads(stages)
        if int(drill_scalar(container, password, 'SELECT count(*) FROM contacts WHERE stage IS NULL')):
            raise RuntimeError('DRILL_CONTACT_WITHOUT_STAGE')
        human_after = int(drill_scalar(container, password,
                                       "SELECT count(*) FROM conversations WHERE control_state='HUMAN_ACTIVE'"))
        if takeover_migration_pending and human_after:
            raise RuntimeError('DRILL_HUMAN_ACTIVE_LEFT')
        if not takeover_migration_pending and human_after != human_before:
            raise RuntimeError('DRILL_HUMAN_ACTIVE_CHANGED')
        result['humanActiveBefore'] = human_before
        result['humanActiveAfter'] = human_after
        restricted = json.loads(runtime_file.read_text())['databaseUrl']
        result['candidateProbe'] = probe(release, restricted, 'candidate')
        result['rollbackProbe'] = probe(current, restricted, 'current')
        result['status'] = 'passed'
        write_json(WORK / 'rehearsal.json', result)
        print(json.dumps(result))
    finally:
        subprocess.run(['docker', 'rm', '-f', container], capture_output=True, timeout=120)
        for path in [dump, runtime_file, WORK / 'private-drill-database.json']:
            path.unlink(missing_ok=True)


# --- cutover / verify -----------------------------------------------------------------------

def database_state():
    code = """import{readFileSync}from'node:fs';import{Pool}from'pg';
const a=JSON.parse(readFileSync('/etc/pulso/administration.json','utf8'));
const p=new Pool({connectionString:a.migrationDatabaseUrl});
try{const r=await p.query("SELECT count(*) FILTER(WHERE send_state IN ('SENDING','UNCERTAIN'))::int AS uncertain,count(*) FILTER(WHERE lease_until>now())::int AS leased,count(*) FILTER(WHERE generation>processed_generation)::int AS pending FROM conversation_jobs");
console.log(JSON.stringify(r.rows[0]));}finally{await p.end();}"""
    return json.loads(run([str(NODE), '--input-type=module', '-e', code], release_path(), ROOT_ENV, timeout=60))


def should_check_new_domain(explicit=None, marker=NEW_DOMAIN_MARKER):
    if explicit is not None:
        return bool(explicit)
    return marker.exists()


def public_origin_checks(check_new_domain):
    checks = [('https://pulso-api.dashblock.fun/health', 200),
              ('https://pulso-api.dashblock.fun/readiness', 200),
              ('https://pulsoadm.dashblock.fun/api/me', 401)]
    if check_new_domain:
        checks += [('https://pulsozap.online/health', 200),
                   ('https://pulsozap.online/readiness', 200),
                   ('https://pulsozap.online/api/me', 401)]
    return checks


def verify_live(check_new_domain=None):
    check_new = should_check_new_domain(check_new_domain)
    ready = wait_ready(3000)
    if ready.get('backup') != 'ok':
        raise RuntimeError('BACKUP_READINESS')
    if response('http://127.0.0.1:3002/eve/v1/health')[0] != 200:
        raise RuntimeError('EVE_NOT_READY')
    if response('http://127.0.0.1:3000/health')[0] != 200:
        raise RuntimeError('LIVENESS')
    for route in PROTECTED_ROUTES:
        if response('http://127.0.0.1:3000' + route)[0] != 401:
            raise RuntimeError('AUTHENTICATION_BOUNDARY')
    index = (ROOT / 'current/apps/web/dist/index.html').read_bytes()
    if response('http://127.0.0.1:4173/')[1] != index:
        raise RuntimeError('PANEL_LOCAL_HASH')
    for url, expected in public_origin_checks(check_new):
        if response(url, 10)[0] != expected:
            raise RuntimeError('PUBLIC_ORIGIN')
    code, public_index = response('https://pulsoadm.dashblock.fun/', 10)
    if code != 200 or public_index != index:
        raise RuntimeError('PUBLIC_PANEL_HASH')
    if check_new:
        code, public_index = response('https://pulsozap.online/painel/', 10)
        if code != 200 or public_index != index:
            raise RuntimeError('PUBLIC_PANEL_HASH_PULSOIA')
    else:
        print('pulsozap.online nao conferido: marcador ' + str(NEW_DOMAIN_MARKER) +
              ' ausente (DNS+tunel ainda nao declarados no ar); hosts antigos conferidos.',
              file=sys.stderr)
    pid = int(run(['systemctl', 'show', 'pulso-api.service', '--property=MainPID', '--value'], ROOT, ROOT_ENV).strip())
    environment = dict(item.split(b'=', 1) for item in Path('/proc/' + str(pid) + '/environ').read_bytes().split(b'\0')
                       if b'=' in item)
    if urlparse(environment.get(b'DATABASE_URL', b'').decode()).username != 'pulso_runtime':
        raise RuntimeError('RUNTIME_DATABASE_IDENTITY')
    if any(key in environment for key in [b'NEON_API_KEY', b'META_ADMIN_ACCESS_TOKEN']):
        raise RuntimeError('MANAGEMENT_SECRET_IN_RUNTIME')
    return {'readiness': ready, 'eve': 200, 'liveness': 200, 'protectedRoutes': 401, 'publicOriginsPassed': True,
            'newDomainChecked': check_new,
            'panelIndexSha256': hashlib.sha256(index).hexdigest(), 'restrictedDatabaseInProcess': True,
            'release': (ROOT / 'current').resolve().name}


def cutover(commit):
    require_root()
    release = release_path()
    verify_sealed(release, commit)
    rehearsal = json.loads((WORK / 'rehearsal.json').read_text())
    if rehearsal.get('status') != 'passed' or rehearsal.get('commit') != commit:
        raise RuntimeError('REHEARSAL_GATE')
    previous = (ROOT / 'current').resolve()
    if previous == release:
        raise RuntimeError('ALREADY_CURRENT')
    if (ROOT / 'ops-tools').resolve() != previous:
        raise RuntimeError('OPS_TOOLS_DIVERGED')
    # The backup unit takes /run/lock/pulso-ops.lock itself: run it before this script holds the lock.
    run(['systemctl', 'start', 'pulso-backup.service'], ROOT, ROOT_ENV, timeout=1500)
    backup = json.loads(Path('/var/lib/pulso-backup/status.json').read_text())
    import datetime
    last = datetime.datetime.fromisoformat(backup['lastSuccessAt'].replace('Z', '+00:00')).timestamp()
    if backup.get('status') != 'ok' or time.time() - last > 1800:
        raise RuntimeError('FRESH_BACKUP_REQUIRED')
    if any(database_state().values()):
        raise RuntimeError('OUTBOUND_NOT_DRAINED')
    lock = open('/run/lock/pulso-ops.lock', 'a')
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    stopped = migrated = linked = False
    start = time.time()
    try:
        run(['systemctl', 'stop', 'pulso-api.service'], ROOT, ROOT_ENV, timeout=90)
        stopped = True
        if any(database_state().values()):
            raise RuntimeError('OUTBOUND_NOT_DRAINED_AFTER_STOP')
        run([str(NODE), '--import', 'tsx', 'scripts/verify-audit-database.ts', 'production'], release,
            {**ROOT_ENV, 'PULSO_AUDIT_DATABASE_CONFIG': str(CONFIG / 'production-database.json')}, timeout=300)
        migrated = True
        atomic_link(ROOT / 'current', release)
        atomic_link(ROOT / 'ops-tools', release)
        linked = True
        run(['systemctl', 'start', 'pulso-api.service'], ROOT, ROOT_ENV, timeout=90)
        run(['systemctl', 'restart', 'pulso-panel.service'], ROOT, ROOT_ENV, timeout=90)
        result = verify_live()
        result.update({'status': 'passed', 'commit': commit, 'previousRelease': previous.name,
                       'backup': {'lastSuccessAt': backup['lastSuccessAt'], 'artifactKey': backup.get('artifactKey')},
                       'database': json.loads((CONFIG / 'database-proof.json').read_text()),
                       'elapsedSeconds': round(time.time() - start, 3)})
        write_json(WORK / 'cutover.json', result)
        print(json.dumps(result))
    except Exception:
        rollback = {'at': time.time(), 'previousRelease': previous.name, 'migrated': migrated}
        try:
            if linked:
                atomic_link(ROOT / 'current', previous)
                atomic_link(ROOT / 'ops-tools', previous)
                run(['systemctl', 'restart', 'pulso-api.service', 'pulso-panel.service'], ROOT, ROOT_ENV, timeout=90)
                # Rollback nunca exige o domínio novo: um túnel fora do ar não
                # pode virar manualRecoveryRequired com a release antiga no ar.
                rollback['health'] = verify_live(check_new_domain=False)
                rollback['status'] = 'restored-previous-release'
            elif stopped and not migrated:
                run(['systemctl', 'start', 'pulso-api.service'], ROOT, ROOT_ENV, timeout=90)
                rollback['status'] = 'previous-release-restarted'
            elif migrated:
                run(['systemctl', 'start', 'pulso-api.service'], ROOT, ROOT_ENV, timeout=90)
                rollback['health'] = verify_live(check_new_domain=False)
                rollback['status'] = 'previous-release-on-migrated-schema'
        except Exception:
            rollback.update({'status': 'failed', 'manualRecoveryRequired': True})
            subprocess.run(['/usr/bin/logger', '--priority', 'daemon.crit', '--tag', 'pulso-release',
                            'Pulso release ' + TASK + ' failed and automatic rollback failed; inspect ' + str(WORK)],
                           capture_output=True)
        write_json(WORK / 'rollback.json', rollback)
        raise
    finally:
        fcntl.flock(lock, fcntl.LOCK_UN)
        lock.close()


def main():
    global TASK, WORK, PHASE
    parser = argparse.ArgumentParser()
    parser.add_argument('stage', choices=['seed', 'prepare', 'seal', 'rehearse', 'cutover', 'verify'])
    parser.add_argument('--task', required=True)
    parser.add_argument('--commit')
    args = parser.parse_args()
    if not args.task.replace('-', '').isalnum() or len(args.task) > 80:
        raise SystemExit('invalid task')
    if args.stage not in ['seed', 'verify'] and (not args.commit or len(args.commit) != 40
                                                 or any(c not in '0123456789abcdef' for c in args.commit)):
        raise SystemExit('commit required')
    TASK = args.task
    WORK = HOME / ('release-' + TASK)
    PHASE = args.stage
    WORK.mkdir(parents=True, exist_ok=True)
    report = WORK / (PHASE + '-status.json')
    try:
        if args.stage == 'seed':
            seed()
        elif args.stage == 'prepare':
            prepare(args.commit)
        elif args.stage == 'seal':
            seal(args.commit)
        elif args.stage == 'rehearse':
            rehearse(args.commit)
        elif args.stage == 'cutover':
            cutover(args.commit)
        elif args.stage == 'verify':
            print(json.dumps(verify_live()))
        write_json(report, {'status': 'passed', 'stage': PHASE, 'finishedAt': time.time()})
        return 0
    except Exception as error:
        failure = {'status': 'failed', 'stage': PHASE, 'errorType': type(error).__name__,
                   'code': str(error) if isinstance(error, RuntimeError) else 'OPERATION_FAILED'}
        write_json(report, {**failure, 'finishedAt': time.time()})
        print(json.dumps(failure))
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
