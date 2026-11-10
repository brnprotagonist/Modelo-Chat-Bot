"""Create off-host recovery material. Never print key or passphrase content."""
from pathlib import Path
import subprocess,secrets,json,os,re,shutil,sys,datetime
label='20261109'
directory=Path.home()/'.config/pulso-recovery'/label
if directory.resolve().is_relative_to(Path.cwd().resolve()):
    raise RuntimeError('Recovery material must stay outside the repository')
directory.mkdir(parents=True,exist_ok=True)
if os.name=='nt':
    sid=subprocess.check_output(['powershell','-NoProfile','-NonInteractive','-Command',
      '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],text=True).strip()
    if not re.fullmatch(r'S-1-[0-9-]+',sid):raise RuntimeError('Cannot determine owner SID')
    r=subprocess.run(['icacls',str(directory),'/inheritance:r','/grant:r','*'+sid+':(OI)(CI)F',
      '*S-1-5-18:(OI)(CI)F'],capture_output=True)
    if r.returncode:raise RuntimeError('Cannot protect recovery folder')
else:directory.chmod(0o700)
gpg=shutil.which('gpg')
if not gpg:raise RuntimeError('GnuPG is required')
# Git for Windows supplies an MSYS GnuPG binary and expects /c/... paths.
git_gpg=Path.home()/'scoop/apps/git/current/usr/bin/gpg.exe'
msys=os.name=='nt' and git_gpg.exists()
if msys:gpg=str(git_gpg)
def gpg_path(path):
    text=path.resolve().as_posix()
    return '/'+text[0].lower()+text[2:] if msys else text

home=directory/'gpg';home.mkdir(exist_ok=True)
if os.name!='nt':home.chmod(0o700)
passfile=directory/'recovery-passphrase.txt'
if not passfile.exists():
    with passfile.open('x',encoding='ascii') as stream:stream.write(secrets.token_hex(32)+'\n')
passphrase=passfile.read_text(encoding='ascii').strip()
if not re.fullmatch('[0-9a-f]{64}',passphrase):raise RuntimeError('Unexpected existing recovery passphrase')
def run(args):
    r=subprocess.run([gpg,'--homedir',gpg_path(home),'--batch',*args],capture_output=True,stdin=subprocess.DEVNULL,timeout=180)
    if r.returncode:
        (directory/'gpg-private-failure.log').write_bytes(r.stderr)
        raise RuntimeError('GnuPG operation failed; private log retained')
    return r.stdout
keys=run(['--with-colons','--list-secret-keys']).decode('utf-8',errors='replace')
if not any(line.startswith('sec:')for line in keys.splitlines()):
    run(['--pinentry-mode','loopback','--passphrase-file',gpg_path(passfile),
      '--quick-generate-key','Pulso backup recovery '+label,'default','default','0'])
    keys=run(['--with-colons','--list-secret-keys']).decode('utf-8',errors='replace')
primary=[]
current=False
for line in keys.splitlines():
    if line.startswith('sec:'):current=True
    elif current and line.startswith('fpr:'):
        primary.append(line.split(':')[9]);current=False
if len(primary)!=1:raise RuntimeError('Expected exactly one recovery identity')
fingerprint=primary[0]
public=run(['--armor','--export',fingerprint])
secret=run(['--pinentry-mode','loopback','--passphrase-file',gpg_path(passfile),'--armor','--export-secret-keys',fingerprint])
(directory/'recovery-public.asc').write_bytes(public)
(directory/'recovery-secret.asc').write_bytes(secret)
js="""import {generateKeyPairSync,createPrivateKey,createPublicKey,createHash} from 'node:crypto';
import{existsSync,readFileSync,writeFileSync}from'node:fs';import{join}from'node:path';
const dir=process.argv[1],priv=join(dir,'signing-private.pem'),pub=join(dir,'signing-public.pem');
if(!existsSync(priv)){const k=generateKeyPairSync('ed25519');writeFileSync(priv,k.privateKey.export({type:'pkcs8',format:'pem'}),{flag:'wx',mode:0o600});}
const privateKey=createPrivateKey(readFileSync(priv));if(privateKey.asymmetricKeyType!=='ed25519')throw Error('Unexpected key type');
const publicKey=createPublicKey(privateKey),pem=publicKey.export({type:'spki',format:'pem'});
if(existsSync(pub)&&readFileSync(pub,'utf8')!==pem)throw Error('Existing public identity mismatch');
writeFileSync(pub,pem,{mode:0o600});
console.log(createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex'));
"""
r=subprocess.run(['node','--input-type=module','-e',js,str(directory)],capture_output=True,text=True,timeout=20)
if r.returncode:raise RuntimeError('Signing key preparation failed')
signer=r.stdout.strip()
if not re.fullmatch('[0-9a-f]{64}',signer):raise RuntimeError('Signing fingerprint missing')
metadata={'version':1,'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),
  'recoveryRecipient':fingerprint,'signerSha256':signer,'privateMaterial':'off-host owner folder',
  'directory':str(directory),'backupPrefix':'pulso-ops-backups/v1/'}
(directory/'recovery-manifest.json').write_text(json.dumps(metadata,indent=2)+'\n',encoding='utf-8')
print(json.dumps({'status':'prepared','directory':str(directory),'recoveryRecipient':fingerprint,'signerSha256':signer}))
