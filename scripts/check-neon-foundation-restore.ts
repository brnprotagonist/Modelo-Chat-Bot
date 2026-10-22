import { spawnSync } from 'node:child_process';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
const remoteProgram =
  "import sys,json,subprocess,secrets,time,os\npayload=json.load(sys.stdin)\nraw=subprocess.check_output(['bash','-lc','set -a; . /home/ubuntu/.config/pulso/runtime.env; env -0'])\nenv=dict(x.split('=',1) for x in raw.decode().split('\\0') if '=' in x)\npassword=secrets.token_hex(24)\nenv['POSTGRES_PASSWORD']=password\ncontainer=None\ntry:\n container=subprocess.check_output(['docker','run','--rm','-d','--name','pulso-neon-restore-d50abdc','--label','pulso.task=neon-economy-20261021','--memory','512m','--cpus','1','--tmpfs','/var/lib/postgresql','-p','127.0.0.1:55433:5432','-e','POSTGRES_PASSWORD','-e','POSTGRES_DB=pulso_restore','postgres:18-alpine'],env=env,text=True).strip()\n for attempt in range(20):\n  ready=subprocess.run(['docker','exec',container,'pg_isready','-U','postgres','-d','pulso_restore'],capture_output=True)\n  if ready.returncode==0:break\n  time.sleep(1)\n else:raise RuntimeError('Disposable Postgres did not become ready')\n env['DATABASE_URL']=payload['databaseUrl']\n env['BACKUP_RESTORE_TARGET_DATABASE_URL']='postgresql://postgres:'+password+'@127.0.0.1:55433/pulso_restore?sslmode=disable'\n env['BACKUP_RESTORE_DOCKER_IMAGE']='postgres:18-alpine'\n env['BACKUP_RESTORE_REPORT_PATH']='/tmp/pulso-d50abdc-restore-report.json'\n env['CONTROLLED_ENVIRONMENT_NAME']='neon-free-new-target-to-disposable-oci'\n result=subprocess.run(['pnpm','exec','tsx','scripts/backup-restore-drill.ts'],cwd='/home/ubuntu/pulso/releases/20261021-d50abdc',env=env,capture_output=True,text=True,timeout=45)\n if result.returncode:\n  error=(result.stderr or result.stdout).replace(payload['databaseUrl'],'[redacted]').replace(password,'[redacted]')\n  print(json.dumps({'status':'failed','stage':'canonical_restore_drill','diagnostic':error[-5000:]}))\n else:\n  print(json.dumps({'status':'passed','report':json.load(open('/tmp/pulso-d50abdc-restore-report.json'))}))\nexcept Exception as error:print(json.dumps({'status':'failed','errorType':type(error).__name__}))\nfinally:\n if container:subprocess.run(['docker','rm','-f',container],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)\n";
const encoded = Buffer.from(remoteProgram).toString('base64');
const remoteCommand = `python3 -c "exec(__import__('base64').b64decode('${encoded}'))"`;
const result = spawnSync(
  'C:/Windows/System32/OpenSSH/ssh.exe',
  ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', 'ubuntu@147.15.75.34', remoteCommand],
  {
    input: JSON.stringify({ databaseUrl }),
    encoding: 'utf8',
    timeout: 55_000,
    windowsHide: true,
  },
);
if (result.stdout) console.log(result.stdout);
if (result.stderr) console.error(result.stderr.replaceAll(databaseUrl, '[redacted]'));
if (result.error || result.status !== 0) process.exitCode = 1;
