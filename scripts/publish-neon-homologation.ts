import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const databaseUrl = process.env.DATABASE_URL;
const configPath = process.env.PULSO_HOMOLOG_CONFIG_PATH;
if (!databaseUrl || !configPath)
  throw new Error('Private database and homologation configuration required');
const config = JSON.parse(readFileSync(configPath, 'utf8'));
const remoteProgram =
  "import os,sys,json,re,shutil,subprocess,tempfile,time,urllib.request,pathlib\npayload=json.load(sys.stdin)\nrelease=pathlib.Path('/home/ubuntu/pulso/releases/20261021-d50abdc')\nconfig=pathlib.Path('/home/ubuntu/.config/pulso/runtime.env')\nbackup=config.with_name('runtime.env.pre-neon-20261021-d50abdc')\ncurrent=pathlib.Path('/home/ubuntu/pulso/current')\nstage='preflight'\nchanged=False\nold=None\ndef atomic_link(target):\n link=current.with_name('current.next-neon-d50abdc')\n if link.exists() or link.is_symlink():raise RuntimeError('Unexpected staging link')\n os.symlink(str(target),str(link));os.replace(str(link),str(current))\ntry:\n if not (release/'apps/eve-agent/dist/server/index.mjs').is_file():raise RuntimeError('Eve artifact missing')\n if not (release/'apps/web/dist/index.html').is_file():raise RuntimeError('Panel artifact missing')\n report=json.load(open('/tmp/pulso-d50abdc-restore-report.json'))\n if report.get('status')!='passed' or report.get('migrationsVerified')!=23:raise RuntimeError('Restore proof missing')\n if 'ep-broad-smoke' not in payload['databaseUrl']:raise RuntimeError('Unexpected database target')\n raw=subprocess.check_output(['bash','-lc','set -a; . /home/ubuntu/.config/pulso/runtime.env; env -0'])\n env=dict(x.split('=',1) for x in raw.decode().split('\\0') if '=' in x)\n if env.get('META_WHATSAPP_PHONE_NUMBER_ID')!=payload['phoneNumberId']:raise RuntimeError('Unexpected WhatsApp number')\n allowed=payload['allowedTestWhatsappUserIds']\n if not allowed or any(not x.isdigit() for x in allowed):raise RuntimeError('Invalid test allowlist')\n updates={'DATABASE_URL':payload['databaseUrl'],'NEON_AUTH_BASE_URL':payload['authBaseUrl'],'SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON':json.dumps(allowed,separators=(',',':')),'SALES_WORKER_ENABLED':'true'}\n env.update(updates)\n stage='migration_check'\n result=subprocess.run(['pnpm','exec','tsx','scripts/release-migrate-and-check.ts'],cwd=str(release),env=env,capture_output=True,text=True,timeout=35)\n if result.returncode:raise RuntimeError('Migration check failed')\n stage='atomic_cutover'\n if backup.exists():raise RuntimeError('Backup already exists; inspect before retry')\n shutil.copy2(config,backup);os.chmod(backup,0o600)\n text=config.read_text()\n import shlex\n for key,value in updates.items():\n  line='export '+key+'='+shlex.quote(value)\n  pattern=r'(?m)^(?:export\\s+)?'+re.escape(key)+r'=.*$'\n  if re.search(pattern,text):text=re.sub(pattern,lambda m:line,text)\n  else:text+='\\n'+line+'\\n'\n fd,name=tempfile.mkstemp(prefix='runtime.neon.',dir=str(config.parent))\n with os.fdopen(fd,'w') as f:f.write(text);f.flush();os.fsync(f.fileno())\n os.chmod(name,0o600)\n old=current.resolve()\n os.replace(name,config);changed=True\n atomic_link(release)\n subprocess.run(['systemctl','--user','restart','pulso-api.service','pulso-panel.service'],check=True,capture_output=True)\n stage='health_check'\n ready=False\n for attempt in range(40):\n  try:\n   with urllib.request.urlopen('http://127.0.0.1:3000/readiness',timeout=3) as response:\n    if response.status==200:ready=True;break\n  except Exception:pass\n  time.sleep(1)\n if not ready:raise RuntimeError('New release not ready')\n final={'status':'published','release':release.name,'previousRelease':old.name,'databaseReady':True,'whatsappWorkerEnabled':True,'allowedTesterCount':len(allowed),'rollbackConfigSaved':True}\n pathlib.Path('/tmp/pulso-cutover-d50abdc.json').write_text(json.dumps(final))\n print(json.dumps(final))\nexcept Exception as error:\n rollback=False\n if changed and old is not None:\n  try:\n   restore=config.with_name('runtime.rollback-neon.tmp')\n   shutil.copy2(backup,restore);os.replace(restore,config);atomic_link(old)\n   subprocess.run(['systemctl','--user','restart','pulso-api.service','pulso-panel.service'],capture_output=True,timeout=25)\n   rollback=True\n  except Exception:pass\n final={'status':'failed','stage':stage,'errorType':type(error).__name__,'rolledBack':rollback}\n pathlib.Path('/tmp/pulso-cutover-d50abdc.json').write_text(json.dumps(final))\n print(json.dumps(final));sys.exit(1)\n";
const encoded = Buffer.from(remoteProgram).toString('base64');
const remoteCommand = `python3 -c "exec(__import__('base64').b64decode('${encoded}'))"`;
const result = spawnSync(
  'C:/Windows/System32/OpenSSH/ssh.exe',
  ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', 'ubuntu@147.15.75.34', remoteCommand],
  {
    input: JSON.stringify({
      databaseUrl,
      authBaseUrl:
        'https://ep-broad-smoke-ayrua8ae.neonauth.c-5.us-east-2.aws.neon.tech/neondb/auth',
      phoneNumberId: config.phoneNumberId,
      allowedTestWhatsappUserIds: config.allowedTestWhatsappUserIds,
    }),
    encoding: 'utf8',
    timeout: 90_000,
    windowsHide: true,
  },
);
if (result.stdout) console.log(result.stdout);
if (result.stderr) console.error(result.stderr.replaceAll(databaseUrl, '[redacted]'));
if (result.error || result.status !== 0) process.exitCode = 1;
