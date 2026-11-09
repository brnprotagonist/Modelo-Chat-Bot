"""Install task-owned backup configuration; stdin contains private signing material."""
from pathlib import Path
import subprocess,json,os,re,hashlib,sys,time
CONFIG=Path('/etc/pulso')
DATA=Path('/var/lib/pulso-backup')
LEGACY=Path('/home/ubuntu/.config/pulso/runtime.env')
CURRENT=Path('/home/ubuntu/pulso/current')
TASK='rollout-20261109'
def command(args):
 r=subprocess.run(args,capture_output=True,timeout=30)
 if r.returncode:raise RuntimeError('CONFIGURATION_COMMAND_FAILED')
 return r.stdout
def write_once(path,data,mode=0o600):
 if path.exists():
  if path.read_bytes()!=data:raise RuntimeError('EXISTING_PRIVATE_CONFIGURATION')
  return
 descriptor=os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,mode)
 with os.fdopen(descriptor,'wb')as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
 os.chmod(path,mode)
def encoded(value):return(json.dumps(value,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode()
def main():
 if os.geteuid()!=0:raise RuntimeError('ROOT_REQUIRED')
 payload=json.load(sys.stdin)
 meta=payload['meta']
 if not re.fullmatch('[A-F0-9]{40,64}',meta['recoveryRecipient']):raise RuntimeError('RECIPIENT_FORMAT')
 if not re.fullmatch('[0-9a-f]{64}',meta['signerSha256']):raise RuntimeError('SIGNER_FORMAT')
 marker=CONFIG/'ops-311-setup.json'
 if marker.exists():
  old=json.loads(marker.read_text())
  if old['recoveryRecipient']!=meta['recoveryRecipient']or old['signerSha256']!=meta['signerSha256']:raise RuntimeError('RECOVERY_IDENTITY_CHANGED')
  print(json.dumps({'status':'already-prepared','recipient':old['recoveryRecipient'],'signerSha256':old['signerSha256']}));return
 if CURRENT.resolve()!=Path('/home/ubuntu/pulso/releases/20261105-clientes-288'):raise RuntimeError('UNEXPECTED_LEGACY_RELEASE')
 CONFIG.mkdir(mode=0o700,exist_ok=True);DATA.mkdir(mode=0o755,exist_ok=True)
 if 'PRIVATE KEY BLOCK' in payload['recoveryPublic']or'BEGIN PGP PUBLIC KEY BLOCK'not in payload['recoveryPublic']:raise RuntimeError('PUBLIC_RECIPIENT_REQUIRED')
 write_once(CONFIG/'backup-recovery-public.asc',payload['recoveryPublic'].encode())
 write_once(CONFIG/'backup-signing-private.pem',payload['signingPrivate'].encode())
 write_once(CONFIG/'backup-signing-public.pem',payload['signingPublic'].encode())
 derived=command(['openssl','pkey','-in',str(CONFIG/'backup-signing-private.pem'),'-pubout'])
 if derived.strip()!=payload['signingPublic'].encode().strip():raise RuntimeError('SIGNING_PAIR_MISMATCH')
 der=command(['openssl','pkey','-pubin','-in',str(CONFIG/'backup-signing-public.pem'),'-outform','DER'])
 if hashlib.sha256(der).hexdigest()!=meta['signerSha256']:raise RuntimeError('SIGNING_IDENTITY_MISMATCH')
 home=DATA/'gnupg';home.mkdir(mode=0o700,exist_ok=True);home.chmod(0o700)
 command(['gpg','--homedir',str(home),'--batch','--import',str(CONFIG/'backup-recovery-public.asc')])
 keys=command(['gpg','--homedir',str(home),'--batch','--with-colons','--list-keys',meta['recoveryRecipient']]).decode()
 first=next((x.split(':')[9]for x in keys.splitlines()if x.startswith('fpr:')),None)
 if first!=meta['recoveryRecipient']:raise RuntimeError('RECOVERY_IDENTITY_MISMATCH')
 secret=command(['gpg','--homedir',str(home),'--batch','--with-colons','--list-secret-keys']).decode()
 if any(x.startswith('sec:')for x in secret.splitlines()):raise RuntimeError('PRIVATE_DECRYPTION_KEY_ON_HOST')
 raw=command(['runuser','-u','ubuntu','--','bash','-lc','set -a; . /home/ubuntu/.config/pulso/runtime.env; env -0'])
 loaded=dict(x.split('=',1)for x in raw.decode().split(chr(0))if'='in x)
 names=re.findall(r'(?m)^(?:export\s+)?([A-Z_][A-Z0-9_]*)=',LEGACY.read_text())
 excluded={'PATH','HOME','USER','LOGNAME','PWD','SHLVL','SHELL','_','XDG_CACHE_HOME'}
 original={k:loaded[k]for k in names if k in loaded and k not in excluded}
 required=['DATABASE_URL','OBJECT_STORAGE_ENDPOINT','OBJECT_STORAGE_REGION','OBJECT_STORAGE_BUCKET','OBJECT_STORAGE_ACCESS_KEY_ID','OBJECT_STORAGE_SECRET_ACCESS_KEY']
 if not all(original.get(k)for k in required):raise RuntimeError('MISSING_EXISTING_PROVIDER_CONFIGURATION')
 storage={field:original[key]for field,key in [
   ('endpoint','OBJECT_STORAGE_ENDPOINT'),('region','OBJECT_STORAGE_REGION'),('bucket','OBJECT_STORAGE_BUCKET'),
   ('accessKeyId','OBJECT_STORAGE_ACCESS_KEY_ID'),('secretAccessKey','OBJECT_STORAGE_SECRET_ACCESS_KEY')]}
 admin={'task':TASK,'migrationDatabaseUrl':original['DATABASE_URL'],'originalRuntime':original,
   'legacyEnvironmentSha256':hashlib.sha256(LEGACY.read_bytes()).hexdigest(),
   'legacyRelease':str(CURRENT.resolve()),
   'legacyPanelIndexSha256':hashlib.sha256((CURRENT/'apps/web/dist/index.html').read_bytes()).hexdigest()}
 write_once(CONFIG/'administration.json',encoded(admin))
 aliases={'runtime-legacy.env':str(LEGACY),'administration.json':str(CONFIG/'administration.json'),
    'backup.json':str(CONFIG/'backup.json')}
 cloud=Path('/home/ubuntu/.cloudflared/pulso-dashblock.yml')
 if cloud.exists():
  aliases['cloudflared.yml']=str(cloud)
  match=re.search(r'(?m)^\s*credentials-file:\s*(.+?)\s*$',cloud.read_text())
  if match:
   credentials=Path(match.group(1).strip().strip(chr(34)).strip(chr(39)))
   if not credentials.is_absolute()or not credentials.resolve().is_relative_to(cloud.parent):raise RuntimeError('TUNNEL_CREDENTIAL_SCOPE')
   aliases['tunnel-credentials.json']=str(credentials)
 backup={'storage':storage,'stateFile':str(DATA/'status.json'),'verifyKeyFile':str(CONFIG/'backup-signing-public.pem'),
   'databaseUrl':original['DATABASE_URL'],'gpgHome':str(home),'recipient':meta['recoveryRecipient'],
   'signingKeyFile':str(CONFIG/'backup-signing-private.pem'),'activeReleaseDirectory':str(CURRENT),'recoveryFiles':aliases}
 write_once(CONFIG/'backup.json',encoded(backup))
 write_once(CONFIG/'owner-recovery-access.json',encoded({'storage':storage,'stateFile':str(DATA/'owner-download.json'),'verifyKeyFile':str(CONFIG/'backup-signing-public.pem')}))
 report={'task':TASK,'status':'prepared','createdAt':time.time(),'recoveryRecipient':meta['recoveryRecipient'],
   'signerSha256':meta['signerSha256'],'decryptionPrivateKeyOnHost':False,
   'legacyEnvironmentSha256':admin['legacyEnvironmentSha256'],'legacyRelease':admin['legacyRelease'],
   'runtimeNodeEnv':original.get('NODE_ENV'),'configurationAliases':sorted(aliases)}
 write_once(marker,encoded(report))
 print(json.dumps(report))
if __name__=='__main__':
 try:main()
 except Exception as error:
  print(json.dumps({'status':'failed','errorType':type(error).__name__}));raise SystemExit(1)
