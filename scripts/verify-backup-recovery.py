"""Restore only the task-owned off-host-decrypted backup into an isolated Docker database."""
from pathlib import Path
import hashlib,json,os,secrets,subprocess,time,urllib.parse
WORK=Path('/home/ubuntu/pulso/rollout-20261109')
PRIVATE=WORK/'restore-private'
NAME='pulso-ops-311-restore'
LABEL='rollout-20261109'
RELEASE=Path('/opt/pulso/releases/20261109-audit-ops-311')
ENV={'PATH':'/home/ubuntu/.local/bin:/usr/local/bin:/usr/bin:/bin','HOME':'/home/ubuntu','LANG':'C.UTF-8'}
def save(path,value):
 fd=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
 with os.fdopen(fd,'w') as f:json.dump(value,f,indent=2);f.write('\n')
def run(args,*,input=None,env=None,timeout=180):
 result=subprocess.run(args,input=input,capture_output=True,env=env or ENV,cwd=RELEASE,timeout=timeout)
 if result.returncode:
  (PRIVATE/'restore-private-error.log').write_bytes(result.stdout+b'\n'+result.stderr)
  (PRIVATE/'restore-private-error.log').chmod(0o600)
  raise RuntimeError('RESTORE_COMMAND_FAILED')
 return result.stdout
def main():
 start=time.monotonic()
 dump=PRIVATE/'database.dump';manifest=PRIVATE/'manifest.json'
 m=json.loads(manifest.read_text())
 if hashlib.sha256(dump.read_bytes()).hexdigest()!=m['databaseDumpSha256']:raise RuntimeError('DUMP_INTEGRITY')
 identity=m['databaseDumpSha256']
 state=PRIVATE/'restore-state.json'
 inspect=subprocess.run(['docker','inspect',NAME],capture_output=True,env=ENV,timeout=15)
 if inspect.returncode==0:
  item=json.loads(inspect.stdout)[0]
  if item['Config']['Labels'].get('pulso.task')!=LABEL or not state.exists():raise RuntimeError('FOREIGN_CONTAINER')
  previous=json.loads(state.read_text())
  if previous['dumpSha256']!=identity:raise RuntimeError('RESTORE_IDENTITY_CHANGED')
 else:
  password=secrets.token_hex(32)
  database='postgresql://postgres:'+password+'@127.0.0.1:65439/pulso_restore?sslmode=disable'
  save(PRIVATE/'clone-database.json',{'databaseUrl':database,'runtimeFile':str(PRIVATE/'runtime-role.json'),
    'manifestFile':str(manifest),'reportFile':str(PRIVATE/'database-proof.json')})
  child={**ENV,'POSTGRES_PASSWORD':password}
  run(['docker','run','-d','--name',NAME,'--label','pulso.task='+LABEL,
    '--restart','no','--memory','1g','--cpus','1','--pids-limit','128',
    '--tmpfs','/var/lib/postgresql:rw,size=768m,mode=0700,uid=70,gid=70',
    '-p','127.0.0.1:65439:5432','-e','POSTGRES_PASSWORD','-e','POSTGRES_DB=pulso_restore',
    'postgres:18-alpine'],env=child)
  save(state,{'dumpSha256':identity,'restored':False,'createdAt':time.time()})
 # Docker first exposes a temporary Unix-only server during initdb. Wait for final TCP readiness.
 deadline=time.monotonic()+60
 while time.monotonic()<deadline:
  ready=subprocess.run(['docker','exec',NAME,'pg_isready','-h','127.0.0.1','-U','postgres','-d','pulso_restore'],capture_output=True,env=ENV)
  if ready.returncode==0:break
  time.sleep(.5)
 else:raise RuntimeError('RESTORE_DATABASE_NOT_READY')
 current=json.loads(state.read_text())
 # Every run restores into an empty task database, even after a prior migration or partial restore.
 # dropdb refuses active connections; the container label and loopback identity were checked above.
 run(['docker','exec',NAME,'dropdb','-U','postgres','--if-exists','pulso_restore'])
 run(['docker','exec',NAME,'createdb','-U','postgres','pulso_restore'])
 current['restored']=False;save(state,current)
 run(['docker','exec','-i',NAME,'pg_restore','-U','postgres','-d','pulso_restore',
     '--no-owner','--no-privileges','--exit-on-error'],input=dump.read_bytes())
 current['restored']=True;current['restoreSeconds']=round(time.monotonic()-start,3);save(state,current)
 child={**ENV,'PULSO_AUDIT_DATABASE_CONFIG':str(PRIVATE/'clone-database.json')}
 result=run(['node','--import','tsx','scripts/verify-audit-database.ts','clone'],env=child)
 proof=json.loads(result)
 proof['restoreSeconds']=current['restoreSeconds']
 proof['dumpSha256']=identity
 proof['offHostDecryption']=True
 save(WORK/'recovery-drill-proof.json',proof)
 print(json.dumps(proof))
if __name__=='__main__':
 try:main()
 except Exception as error:
  print(json.dumps({'status':'failed','code':str(error)if isinstance(error,RuntimeError)else type(error).__name__}))
  raise SystemExit(1)
