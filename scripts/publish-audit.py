"""Audited rollout operations. Secrets stay in protected files and child memory."""
from pathlib import Path
import argparse,fcntl,hashlib,json,os,subprocess,sys,time,pwd,stat
TASK='20261109-audit-ops-311'
ROOT=Path('/opt/pulso')
WORK=Path('/home/ubuntu/pulso/rollout-20261109')
RELEASES={
 'candidate':ROOT/'releases'/TASK,
 'safe':ROOT/'releases/20261109-audit-safe-310',
}
OLD=Path('/home/ubuntu/pulso/releases/20261105-clientes-288')
SAFE_COMMIT='022fc07bf4b6fb944fbd3cf82697eebbe2cc1a3d'
CONFIG=Path('/etc/pulso')
NEW_DOMAIN_MARKER=CONFIG/'new-domain-live'
def should_check_new_domain(explicit=None,marker=NEW_DOMAIN_MARKER):
 if explicit is not None:return bool(explicit)
 return marker.exists()
PHASE='unknown'
RUNTIME_KEYS=frozenset(['AI_GATEWAY_API_KEY', 'AI_GATEWAY_BASE_URL', 'AI_GATEWAY_MODEL', 'AI_GATEWAY_TRANSCRIPTION_MODEL', 'ALLOW_AGENTIC_SALES_RUNTIME', 'ASSISTANT_CATALOG_ENABLED', 'ASSISTANT_CONFIGURATOR_API_KEY', 'ASSISTANT_CONFIGURATOR_BASE_URL', 'ASSISTANT_CONFIGURATOR_ENABLED', 'ASSISTANT_CONFIGURATOR_MODEL', 'ASSISTANT_CONFIGURATOR_TRANSCRIPTION_MODEL', 'ASSISTANT_DRAFT_ENABLED', 'ASSISTANT_SIMULATION_ENABLED', 'AUTH_COOKIE_SAME_SITE', 'BACKUP_STATUS_FILE', 'CRM_ENABLED', 'DATABASE_URL', 'EVE_AGENT_BASIC_PASSWORD', 'EVE_AGENT_BASIC_USERNAME', 'EVE_AGENT_URL', 'HOST', 'META_APP_SECRET', 'META_GRAPH_API_VERSION', 'META_NOTIFICATION_RECIPIENTS_JSON', 'META_NOTIFICATION_TEMPLATE_LANGUAGE', 'META_NOTIFICATION_TEMPLATE_NAME', 'META_WEBHOOK_VERIFY_TOKEN', 'META_WHATSAPP_ACCESS_TOKEN', 'META_WHATSAPP_PHONE_NUMBER_ID', 'NEON_AUTH_BASE_URL', 'NEON_AUTH_COOKIE_SECRET', 'NODE_ENV', 'OBJECT_STORAGE_ACCESS_KEY_ID', 'OBJECT_STORAGE_BUCKET', 'OBJECT_STORAGE_ENDPOINT', 'OBJECT_STORAGE_REGION', 'OBJECT_STORAGE_SECRET_ACCESS_KEY', 'PORT', 'RESEND_API_KEY', 'RESEND_FROM', 'SALES_AGENT_RUNTIME', 'SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON', 'SALES_TEST_FIRST_CONTACT_SINCE', 'SALES_WORKER_ENABLED', 'WEB_ORIGIN'])
def runtime_environment(original,database_url):
 result={key:value for key,value in original.items()if key in RUNTIME_KEYS}
 result.update({'DATABASE_URL':database_url,'BACKUP_STATUS_FILE':'/var/lib/pulso-backup/status.json'})
 return result
def write_json(path,value,mode=0o600):
 path.parent.mkdir(parents=True,exist_ok=True)
 temp=path.with_name('.'+path.name+'.tmp')
 descriptor=os.open(temp,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,mode)
 with os.fdopen(descriptor,'w',encoding='utf-8') as stream:
  json.dump(value,stream,indent=2);stream.write('\n');stream.flush();os.fsync(stream.fileno())
 os.chmod(temp,mode);os.replace(temp,path)
def run(args,cwd,environment=None,timeout=900):
 env=environment or {'HOME':'/home/ubuntu','PATH':'/home/ubuntu/.local/bin:/usr/local/bin:/usr/bin:/bin','LANG':'C.UTF-8'}
 result=subprocess.run(args,cwd=cwd,env=env,capture_output=True,timeout=timeout)
 if result.returncode:
  logfile=WORK/('private-'+PHASE+'-failure.log')
  descriptor=os.open(logfile,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
  with os.fdopen(descriptor,'wb')as stream:stream.write(result.stdout+b'\n'+result.stderr)
  raise RuntimeError('OPERATIONAL_COMMAND_FAILED')
 return result.stdout.decode('utf-8',errors='replace')
def build_fingerprint(release):
 paths=[release/'pnpm-lock.yaml',release/'apps/eve-agent/package.json',release/'apps/web/package.json']
 paths += [p for name in ['apps/eve-agent/agent','apps/web/src','packages/database/src'] for p in (release/name).rglob('*') if p.is_file()]
 paths += [release/'apps/web/vite.config.ts',release/'apps/web/index.html']
 digest=hashlib.sha256()
 for path in sorted(paths):
  digest.update(str(path.relative_to(release)).encode());digest.update(path.read_bytes())
 return digest.hexdigest()
def artifact_fingerprint(release):
 digest=hashlib.sha256()
 for folder in ['apps/web/dist','apps/eve-agent/.output']:
  root=release/folder
  if not root.resolve().is_relative_to(release):raise RuntimeError('ARTIFACT_SCOPE')
  files=sorted(path for path in root.rglob('*')if path.is_file())
  if not files:raise RuntimeError('MISSING_ARTIFACT')
  for path in files:
   if not path.resolve().is_relative_to(release):raise RuntimeError('ARTIFACT_SCOPE')
   digest.update(str(path.relative_to(release)).encode());digest.update(path.read_bytes())
 return digest.hexdigest()
def verify_frozen_release(release,commit):
 manifest=json.loads((WORK/(release.name+'-source-manifest.json')).read_text())
 if manifest['commit']!=commit:raise RuntimeError('SOURCE_MANIFEST_COMMIT')
 files=manifest['files']
 required=['apps/api/src/server.ts','packages/database/src/runtime-role.ts','package.json','pnpm-lock.yaml']
 if release==RELEASES['candidate']:required+=['scripts/publish-audit.py','scripts/verify-audit-database.ts','ops/systemd/pulso-api.service']
 if not all(name in files for name in required):raise RuntimeError('SOURCE_MANIFEST_INCOMPLETE')
 for name,expected in files.items():
  path=release/name
  if Path(name).is_absolute()or'..'in Path(name).parts or path.is_symlink()or not path.resolve().is_relative_to(release):raise RuntimeError('SOURCE_FILE_SCOPE')
  if hashlib.sha256(path.read_bytes()).hexdigest()!=expected:raise RuntimeError('FROZEN_SOURCE_CHANGED')
 if artifact_fingerprint(release)!=manifest['artifactSha256']:raise RuntimeError('FROZEN_ARTIFACT_CHANGED')

def prepare(release):
 if release not in RELEASES.values() or release.is_symlink():raise RuntimeError('RELEASE_SCOPE')
 if not release.is_dir():raise RuntimeError('MISSING_SOURCE')
 env={'HOME':'/home/ubuntu','PATH':'/home/ubuntu/.local/bin:/usr/local/bin:/usr/bin:/bin',
      'LANG':'C.UTF-8','VITE_API_BASE_URL':''}
 if run(['node','--version'],release,env).strip()!='v26.9.0':raise RuntimeError('NODE_VERSION')
 run(['pnpm','install','--frozen-lockfile','--package-import-method','copy'],release,env)
 run(['pnpm','--filter','@pulso/eve-agent','build'],release,env)
 agent=release/'apps/eve-agent'
 output=agent/'.output'
 if not (output/'server/index.mjs').is_file():
  entries=list((agent/'.eve/builds').glob('*/output/server/index.mjs'))
  if len(entries)!=1 or output.exists() or output.is_symlink():raise RuntimeError('AMBIGUOUS_EVE_BUILD')
  output.symlink_to(entries[0].parent.parent.relative_to(agent))
 distribution=agent/'dist'
 if not distribution.exists() and not distribution.is_symlink():distribution.symlink_to('.output')
 if not (distribution/'server/index.mjs').is_file():raise RuntimeError('MISSING_EVE_BUILD')
 run(['pnpm','--filter','@pulso/web','build'],release,env)
 if not (release/'apps/web/dist/index.html').is_file():raise RuntimeError('MISSING_PANEL_BUILD')
 report={'status':'prepared','release':release.name,'buildFingerprint':build_fingerprint(release),
         'panelIndexSha256':hashlib.sha256((release/'apps/web/dist/index.html').read_bytes()).hexdigest(),
         'preparedAt':time.time()}
 write_json(WORK/(release.name+'-prepare.json'),report)
 print(json.dumps(report))
def inspect():
 result={}
 for name in ['pulso-api.service','pulso-panel.service']:
  result[name]=run(['systemctl','--user','is-active',name],OLD,timeout=10).strip()
 print(json.dumps({'legacyRelease':str(Path('/home/ubuntu/pulso/current').resolve()),'services':result}))

def require_root():
 if os.geteuid()!=0:raise RuntimeError('ROOT_REQUIRED')
def install_identities():
 require_root()
 for name in ['pulso-api','pulso-panel']:
  try:
   user=pwd.getpwnam(name)
   if user.pw_shell not in ['/usr/sbin/nologin','/bin/false'] or user.pw_uid<100:raise RuntimeError('UNEXPECTED_SERVICE_IDENTITY')
  except KeyError:
   run(['/usr/sbin/useradd','--system','--user-group','--home-dir','/var/lib/'+name,'--shell','/usr/sbin/nologin',name],ROOT)
  user=pwd.getpwnam(name)
  for folder in [Path('/var/lib')/name,Path('/var/cache')/name]:
   folder.mkdir(mode=0o700,exist_ok=True);os.chown(folder,user.pw_uid,user.pw_gid);folder.chmod(0o700)
 toolchain=ROOT/'toolchain'
 toolchain.mkdir(mode=0o755,exist_ok=True)
 (toolchain/'bin').mkdir(mode=0o755,exist_ok=True)
 import shutil
 node=Path('/home/ubuntu/.local/opt/node-v26.9.0/bin/node')
 target=toolchain/'bin/node'
 if target.exists():
  if hashlib.sha256(target.read_bytes()).digest()!=hashlib.sha256(node.read_bytes()).digest():raise RuntimeError('TOOLCHAIN_IDENTITY')
 else:shutil.copy2(node,target)
 pnpm=toolchain/'pnpm'
 if not pnpm.exists():shutil.copytree('/home/ubuntu/.local/lib/node_modules/pnpm',pnpm,symlinks=True)
 entry=pnpm/'bin/pnpm.mjs'
 if not entry.is_file():raise RuntimeError('PNPM_ENTRY_MISSING')
 (toolchain/'bin/pnpm').write_text('#!/bin/sh\nexec /opt/pulso/toolchain/bin/node /opt/pulso/toolchain/pnpm/bin/pnpm.mjs --config.verify-deps-before-run=false "$@"\n')
 (toolchain/'bin/pnpm').chmod(0o755)
 for directory in [toolchain,*RELEASES.values()]:
  for base,folders,files in os.walk(directory,followlinks=False):
   for path in [Path(base),*[Path(base)/x for x in folders+files]]:
    if path.is_symlink():
     if not path.resolve().is_relative_to(directory):raise RuntimeError('EXTERNAL_ARTIFACT_SYMLINK')
     os.lchown(path,0,0);continue
    os.chown(path,0,0);path.chmod(stat.S_IMODE(path.stat().st_mode)&~0o022)
 for directory in [Path('/var/lib/pulso-api/eve-workflow'),Path('/var/lib/pulso-api/probe-eve-workflow')]:
  directory.mkdir(mode=0o700,exist_ok=True);user=pwd.getpwnam('pulso-api');os.chown(directory,user.pw_uid,user.pw_gid)
 for release in RELEASES.values():
  (release/'apps/eve-agent/.eve/.workflow-data').mkdir(mode=0o755,exist_ok=True)
 print(json.dumps({'status':'identities-prepared','runtimeUser':'pulso-api','panelUser':'pulso-panel',
  'node':run([str(target),'--version'],ROOT).strip(),'pnpm':run([str(toolchain/'bin/pnpm'),'--version'],ROOT).strip()}))

def env_file(path,values):
 for key,value in values.items():
  if not key.replace('_','').isalnum() or '\x00' in value or '\n' in value or '\r' in value:raise RuntimeError('ENV_VALUE_FORMAT')
 # systemd EnvironmentFile double-quote escaping, including literal dollars.
 text=''.join(key+'="'+value.replace('\\','\\\\').replace('"','\\"')+'"\n' for key,value in sorted(values.items()))
 descriptor=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
 with os.fdopen(descriptor,'w')as stream:stream.write(text)
 os.chmod(path,0o600)

def response(url,timeout=3):
 for attempt in range(3):
  result=subprocess.run(['curl','--silent','--show-error','--connect-timeout',str(min(timeout,3)),
   '--max-time',str(timeout),'--write-out',chr(10)+'%{http_code}',url],capture_output=True,timeout=timeout+3)
  if result.returncode==0:
   body,code=result.stdout.rsplit(bytes([10]),1)
   return int(code),body
  if attempt<2:time.sleep(.3)
 raise OSError('HTTP_TRANSPORT_FAILED')
def wait_ready(port,seconds=70):
 deadline=time.monotonic()+seconds
 while time.monotonic()<deadline:
  try:
   code,body=response('http://127.0.0.1:'+str(port)+'/readiness')
   if code==200:return json.loads(body)
  except (OSError,ValueError):pass
  time.sleep(.5)
 raise RuntimeError('APPLICATION_NOT_READY')

def probe(release):
 require_root()
 original=json.loads((CONFIG/'administration.json').read_text())['originalRuntime']
 runtime=json.loads((WORK/'restore-private/runtime-role.json').read_text())['databaseUrl']
 values={
  'NODE_ENV':'production','HOST':'127.0.0.1','PORT':'3005','DATABASE_URL':runtime,
  'NEON_AUTH_BASE_URL':original['NEON_AUTH_BASE_URL'],'NEON_AUTH_COOKIE_SECRET':'ops-probe-'+('a'*64),
  'WEB_ORIGIN':'https://pulsozap.online','META_APP_SECRET':'ops-probe',
  'META_WEBHOOK_VERIFY_TOKEN':'ops-probe','SALES_WORKER_ENABLED':'false',
  'ASSISTANT_SIMULATION_ENABLED':'false','ASSISTANT_CONFIGURATOR_ENABLED':'false',
  'ASSISTANT_DRAFT_ENABLED':'false','ASSISTANT_CATALOG_ENABLED':'false','CRM_ENABLED':'true',
  'SALES_AGENT_RUNTIME':'eve','ALLOW_AGENTIC_SALES_RUNTIME':'1','EVE_AGENT_URL':'http://127.0.0.1:3006',
  'EVE_AGENT_BASIC_PASSWORD':'ops-probe-'+('b'*32),'BACKUP_STATUS_FILE':'/var/lib/pulso-backup/status.json',
  'HOME':'/var/lib/pulso-api','XDG_CACHE_HOME':'/var/cache/pulso-api',
  'PATH':'/opt/pulso/toolchain/bin:/usr/local/bin:/usr/bin:/bin',
 }
 envpath=CONFIG/('probe-'+release.name+'.env');env_file(envpath,values)
 unit='pulso-ops-311-probe'
 existing=subprocess.run(['systemctl','is-active',unit],capture_output=True)
 if existing.returncode==0:raise RuntimeError('PROBE_ALREADY_RUNNING')
 subprocess.run(['systemctl','reset-failed',unit],capture_output=True)
 properties=['User=pulso-api','Group=pulso-api','EnvironmentFile='+str(envpath),
   'WorkingDirectory='+str(release),'NoNewPrivileges=true','ProtectSystem=strict','ProtectHome=true',
   'PrivateTmp=true','CapabilityBoundingSet=',
   'BindPaths=/var/lib/pulso-api/probe-eve-workflow:'+str(release/'apps/eve-agent/.eve/.workflow-data'),
   'ReadWritePaths=/var/lib/pulso-api /var/cache/pulso-api '+str(release/'apps/eve-agent/.eve/.workflow-data'),
   'KillMode=control-group','TimeoutStopSec=30']
 args=['systemd-run','--unit='+unit,'--collect']
 for value in properties:args+=['--property='+value]
 args += ['/opt/pulso/toolchain/bin/pnpm','start:production']
 try:
  run(args,release)
  ready=wait_ready(3005)
  if not unit_hardened(unit+'.service','pulso-api'):raise RuntimeError('PROBE_HARDENING_FAILED')
  if response('http://127.0.0.1:3006/eve/v1/health')[0]!=200:raise RuntimeError('EVE_PROBE_FAILED')
  for route in ['/api/me','/api/conversations','/api/clients']:
   if response('http://127.0.0.1:3005'+route)[0]!=401:raise RuntimeError('UNAUTHENTICATED_ROUTE')
  result={'status':'passed','release':release.name,'readiness':ready,'eve':200,
   'protectedRoutes':401,'hardeningVerified':True,'noProviderCalls':'workers and configurator disabled; no provider credentials'}
  write_json(WORK/(release.name+'-probe.json'),result)
  print(json.dumps(result))
 finally:
  subprocess.run(['systemctl','stop',unit],capture_output=True,timeout=40)
  envpath.unlink(missing_ok=True)


ROOT_ENV={'HOME':'/root','PATH':'/opt/pulso/toolchain/bin:/usr/sbin:/usr/bin:/bin','LANG':'C.UTF-8'}
def atomic_link(path,target):
 if path.exists() and not path.is_symlink():raise RuntimeError('NON_SYMLINK_POINTER')
 temp=path.with_name('.'+path.name+'-311.tmp')
 if temp.exists() or temp.is_symlink():raise RuntimeError('EXISTING_TEMPORARY_POINTER')
 temp.symlink_to(target);os.replace(temp,path)
def legacy_services(action):
 ubuntu=pwd.getpwnam('ubuntu')
 return run(['/usr/sbin/runuser','-u','ubuntu','--','env','XDG_RUNTIME_DIR=/run/user/'+str(ubuntu.pw_uid),
   'DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/'+str(ubuntu.pw_uid)+'/bus',
   'systemctl','--user',action,'pulso-api.service','pulso-panel.service'],ROOT,ROOT_ENV,timeout=60)
def database_state():
 code="""import{readFileSync}from'node:fs';import{Pool}from'pg';
const a=JSON.parse(readFileSync('/etc/pulso/administration.json','utf8'));
const p=new Pool({connectionString:a.migrationDatabaseUrl});
try{const r=await p.query("SELECT count(*) FILTER(WHERE send_state IN ('SENDING','UNCERTAIN'))::int AS uncertain,count(*) FILTER(WHERE lease_until>now())::int AS leased,count(*) FILTER(WHERE generation>processed_generation)::int AS pending FROM conversation_jobs");
console.log(JSON.stringify(r.rows[0]));}finally{await p.end();}"""
 return json.loads(run([str(ROOT/'toolchain/bin/node'),'--input-type=module','-e',code],RELEASES['candidate'],ROOT_ENV,timeout=30))
def unit_hardened(unit,user):
 data=run(['systemctl','show',unit,'--property=User,NoNewPrivileges,ProtectSystem,ProtectHome,CapabilityBoundingSet'],ROOT,ROOT_ENV)
 settings=dict(line.split('=',1)for line in data.splitlines()if'='in line)
 expected={'User':user,'NoNewPrivileges':'yes','ProtectSystem':'strict','ProtectHome':'yes','CapabilityBoundingSet':''}
 return all(settings.get(key)==value for key,value in expected.items())

def security_proof():
 failures=[]
 for name in ['pulso-api','pulso-panel']:
  for path in ['/etc/pulso/administration.json','/etc/pulso/backup-signing-private.pem',
               '/home/ubuntu/.config/pulso/runtime.env']:
   r=subprocess.run(['/usr/sbin/runuser','-u',name,'--','test','-r',path],capture_output=True)
   if r.returncode==0:failures.append(name+':administrative-read')
  r=subprocess.run(['/usr/sbin/runuser','-u',name,'--','test','-w',str(RELEASES['candidate']/'apps/api/src/server.ts')],capture_output=True)
  if r.returncode==0:failures.append(name+':code-write')
  r=subprocess.run(['/usr/sbin/runuser','-u',name,'--','test','-w','/var/run/docker.sock'],capture_output=True)
  if r.returncode==0:failures.append(name+':docker-access')
  r=subprocess.run(['/usr/sbin/runuser','-u',name,'--','sudo','-n','true'],capture_output=True)
  if r.returncode==0:failures.append(name+':sudo')
  if not unit_hardened(name+'.service',name):failures.append(name+':unit-hardening')
 pid=int(run(['systemctl','show','pulso-api.service','--property=MainPID','--value'],ROOT,ROOT_ENV).strip())
 if pid<=0:failures.append('api:missing-process')
 else:
  entries=Path('/proc/'+str(pid)+'/environ').read_bytes().split(bytes([0]))
  environment=dict(item.split(b'=',1)for item in entries if b'='in item)
  if any(key in environment for key in [b'NEON_API_KEY',b'META_ADMIN_ACCESS_TOKEN']):failures.append('api:management-secret')
  from urllib.parse import urlparse
  if urlparse(environment.get(b'DATABASE_URL',b'').decode()).username!='pulso_runtime':failures.append('api:database-identity')
 if failures:raise RuntimeError('RUNTIME_ISOLATION_FAILED')
 return {'unusedManagementVariablesExcluded':True,'restrictedDatabaseInProcess':True,'administrativeFilesDenied':True,'codeWritesDenied':True,'dockerDenied':True,'sudoDenied':True,
         'separateServiceUsers':True,'noNewPrivileges':True}
def verify_live(require_backup=True,check_new_domain=None):
 check_new=should_check_new_domain(check_new_domain)
 ready=wait_ready(3000)
 if require_backup and ready.get('backup')!='ok':raise RuntimeError('BACKUP_READINESS')
 if response('http://127.0.0.1:3002/eve/v1/health')[0]!=200:raise RuntimeError('EVE_NOT_READY')
 if response('http://127.0.0.1:3000/health')[0]!=200:raise RuntimeError('LIVENESS')
 for route in ['/api/me','/api/conversations','/api/clients']:
  if response('http://127.0.0.1:3000'+route)[0]!=401:raise RuntimeError('AUTHENTICATION_BOUNDARY')
 index=(ROOT/'current/apps/web/dist/index.html').read_bytes()
 if response('http://127.0.0.1:4173/')[1]!=index:raise RuntimeError('PANEL_LOCAL_HASH')
 checks=[('https://pulso-api.dashblock.fun/health',200),
         ('https://pulso-api.dashblock.fun/readiness',200),
         ('https://pulsoadm.dashblock.fun/api/me',401)]
 if check_new:checks+=[('https://pulsozap.online/health',200),('https://pulsozap.online/readiness',200),('https://pulsozap.online/api/me',401)]
 for url,expected in checks:
  if response(url,10)[0]!=expected:raise RuntimeError('PUBLIC_ORIGIN')
 public_code,public_index=response('https://pulsoadm.dashblock.fun/',10)
 if public_code!=200 or public_index!=index:raise RuntimeError('PUBLIC_PANEL_HASH')
 if check_new:
  public_code,public_index=response('https://pulsozap.online/painel/',10)
  if public_code!=200 or public_index!=index:raise RuntimeError('PUBLIC_PANEL_HASH_PULSOIA')
 else:print('pulsozap.online nao conferido: marcador '+str(NEW_DOMAIN_MARKER)+' ausente.',file=sys.stderr)
 return {'readiness':ready,'eve':200,'liveness':200,'protectedRoutes':401,'publicOriginsPassed':True,'newDomainChecked':check_new,
   'panelIndexSha256':hashlib.sha256(index).hexdigest(),'security':security_proof()}
def cutover(commit):
 require_root()
 if not commit or len(commit)!=40 or any(x not in 'abcdef0123456789'for x in commit):raise RuntimeError('COMMIT_REQUIRED')
 receipt=json.loads((WORK/'approved-candidate.json').read_text())
 if receipt.get('commit')!=commit or receipt.get('ci')!='passed' or receipt.get('independentReview')!='passed':raise RuntimeError('SOURCE_GATE')
 for name,release in RELEASES.items():
  expected=commit if name=='candidate'else SAFE_COMMIT
  if (release/'.pulso-source-commit').read_text().strip()!=expected:raise RuntimeError('RELEASE_PROVENANCE')
  verify_frozen_release(release,expected)
  prep=json.loads((WORK/(release.name+'-prepare.json')).read_text())
  proof=json.loads((WORK/(release.name+'-probe.json')).read_text())
  if proof.get('status')!='passed'or prep['buildFingerprint']!=build_fingerprint(release):raise RuntimeError('ARTIFACT_GATE')
 if json.loads((WORK/'recovery-drill-proof.json').read_text()).get('status')!='passed':raise RuntimeError('RECOVERY_GATE')
 if (ROOT/'current').exists()or(ROOT/'current').is_symlink():raise RuntimeError('ALREADY_CUT_OVER')
 backup=json.loads(Path('/var/lib/pulso-backup/status.json').read_text())
 import datetime
 last=datetime.datetime.fromisoformat(backup['lastSuccessAt'].replace('Z','+00:00')).timestamp()
 if backup.get('status')!='ok'or time.time()-last>7200:raise RuntimeError('FRESH_BACKUP_REQUIRED')
 admin_baseline=json.loads((CONFIG/'administration.json').read_text())
 if hashlib.sha256(Path('/home/ubuntu/.config/pulso/runtime.env').read_bytes()).hexdigest()!=admin_baseline['legacyEnvironmentSha256']:raise RuntimeError('LEGACY_ENVIRONMENT_CHANGED')
 if str(Path('/home/ubuntu/pulso/current').resolve())!=admin_baseline['legacyRelease']:raise RuntimeError('LEGACY_RELEASE_CHANGED')
 state=database_state()
 if any(state.values()):raise RuntimeError('OUTBOUND_NOT_DRAINED')
 lock=open('/run/lock/pulso-ops.lock','a')
 fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
 stopped=False;migration_started=False;restricted_ready=False
 start=time.time()
 try:
  legacy_services('stop');stopped=True
  if any(database_state().values()):raise RuntimeError('OUTBOUND_NOT_DRAINED_AFTER_STOP')
  admin=json.loads((CONFIG/'administration.json').read_text())
  dbconfig={'databaseUrl':admin['migrationDatabaseUrl'],'runtimeFile':str(CONFIG/'runtime-role.json'),
   'reportFile':str(CONFIG/'database-proof.json')}
  write_json(CONFIG/'production-database.json',dbconfig)
  migration_started=True
  run([str(ROOT/'toolchain/bin/node'),'--import','tsx','scripts/verify-audit-database.ts','production'],
    RELEASES['candidate'],{**ROOT_ENV,'PULSO_AUDIT_DATABASE_CONFIG':str(CONFIG/'production-database.json')},timeout=180)
  restricted=json.loads((CONFIG/'runtime-role.json').read_text())
  runtime=runtime_environment(admin['originalRuntime'],restricted['databaseUrl'])
  env_file(CONFIG/'runtime.env',runtime);restricted_ready=True
  atomic_link(ROOT/'current',RELEASES['candidate'])
  atomic_link(ROOT/'ops-tools',RELEASES['candidate'])
  backup_config=json.loads((CONFIG/'backup.json').read_text())
  backup_config['activeReleaseDirectory']=str(ROOT/'current')
  backup_config['recoveryFiles'].update({'runtime.env':str(CONFIG/'runtime.env'),
    'runtime-role.json':str(CONFIG/'runtime-role.json')})
  write_json(CONFIG/'backup.json',backup_config)
  import shutil
  for source in (RELEASES['candidate']/'ops/systemd').glob('pulso-*.service'):
   if source.name=='pulso-dashblock-tunnel.service':continue
   shutil.copyfile(source,Path('/etc/systemd/system')/source.name)
   (Path('/etc/systemd/system')/source.name).chmod(0o644)
  for source in (RELEASES['candidate']/'ops/systemd').glob('pulso-*.timer'):
   shutil.copyfile(source,Path('/etc/systemd/system')/source.name)
   (Path('/etc/systemd/system')/source.name).chmod(0o644)
  run(['systemctl','daemon-reload'],ROOT,ROOT_ENV)
  run(['systemctl','enable','pulso-api.service','pulso-panel.service'],ROOT,ROOT_ENV)
  run(['systemctl','start','pulso-api.service','pulso-panel.service'],ROOT,ROOT_ENV,timeout=90)
  result=verify_live()
  atomic_link(Path('/home/ubuntu/pulso/current'),ROOT/'current')
  legacy_services('disable')
  fcntl.flock(lock,fcntl.LOCK_UN)
  run(['systemctl','start','pulso-backup.service'],ROOT,ROOT_ENV,timeout=600)
  run(['systemctl','enable','--now','pulso-backup.timer','pulso-backup-monitor.timer'],ROOT,ROOT_ENV)
  run(['systemctl','start','pulso-backup-monitor.service'],ROOT,ROOT_ENV)
  result.update({'status':'passed','commit':commit,'release':str(RELEASES['candidate']),
   'database':json.loads((CONFIG/'database-proof.json').read_text()),
   'backup':json.loads(Path('/var/lib/pulso-backup/status.json').read_text()),
   'elapsedSeconds':round(time.time()-start,3),
   'flags':{k:runtime.get(k)for k in ['NODE_ENV','SALES_AGENT_RUNTIME','ALLOW_AGENTIC_SALES_RUNTIME',
    'AI_GATEWAY_MODEL','SALES_WORKER_ENABLED','CRM_ENABLED','ASSISTANT_CONFIGURATOR_ENABLED',
    'ASSISTANT_CONFIGURATOR_MODEL']}})
  write_json(WORK/'production-cutover-proof.json',result)
  print(json.dumps(result))
 except Exception:
  if restricted_ready and(ROOT/'current').is_symlink():
   rollback={'release':str(RELEASES['safe']),'restrictedRuntime':True,'at':time.time()}
   try:
    verify_frozen_release(RELEASES['safe'],SAFE_COMMIT)
    atomic_link(ROOT/'current',RELEASES['safe'])
    run(['systemctl','restart','pulso-api.service','pulso-panel.service'],ROOT,ROOT_ENV,timeout=90)
    rollback['health']=verify_live(require_backup=False,check_new_domain=False)
    rollback['status']='passed'
   except Exception:
    rollback.update({'status':'failed','manualRecoveryRequired':True})
   write_json(WORK/'automatic-rollback.json',rollback)
  elif stopped and migration_started:
   # Schema/role safety is unproven. Preserve the snapshot and stop rather than expose owner credentials.
   write_json(WORK/'migration-blocked.json',{'status':'blocked','services':'stopped',
     'manualRecoveryRequired':True,'legacyPrivilegedFallbackProhibited':True,'at':time.time()})
   subprocess.run(['/usr/bin/logger','--priority','daemon.crit','--tag','pulso-rollout',
    'Pulso migration failed; services held stopped; inspect protected rollout evidence and recover with restricted credentials.'],capture_output=True)
  elif stopped:legacy_services('start')
  raise
 finally:
  fcntl.flock(lock,fcntl.LOCK_UN);lock.close()

def main():
 global PHASE
 parser=argparse.ArgumentParser()
 parser.add_argument('stage',choices=['inspect','prepare','identities','probe','cutover','verify'])
 parser.add_argument('--commit')
 parser.add_argument('--release',choices=list(RELEASES),default='candidate')
 args=parser.parse_args();PHASE=args.stage+'-'+args.release
 WORK.mkdir(parents=True,exist_ok=True)
 report=WORK/(PHASE+'-status.json')
 write_json(report,{'status':'running','stage':PHASE,'startedAt':time.time()})
 try:
  if args.stage=='inspect':inspect()
  elif args.stage=='prepare':prepare(RELEASES[args.release])
  elif args.stage=='identities':install_identities()
  elif args.stage=='probe':probe(RELEASES[args.release])
  elif args.stage=='cutover':cutover(args.commit)
  elif args.stage=='verify':print(json.dumps(verify_live()))
  write_json(report,{'status':'passed','stage':PHASE,'finishedAt':time.time()})
 except Exception as error:
  write_json(report,{'status':'failed','stage':PHASE,'errorType':type(error).__name__,'code':str(error)if isinstance(error,RuntimeError)else'OPERATION_FAILED','finishedAt':time.time()})
  print(json.dumps({'status':'failed','stage':PHASE,'errorType':type(error).__name__,'code':str(error)if isinstance(error,RuntimeError)else'OPERATION_FAILED'}))
  return 1
 return 0
if __name__=='__main__':raise SystemExit(main())
