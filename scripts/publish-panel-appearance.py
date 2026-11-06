"""Publish the authorized frontend only, retaining an atomic rollback directory."""
import argparse
import ctypes
import fcntl
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import urllib.request

ROOT = Path('/home/ubuntu/pulso')
EXPECTED = ROOT / 'releases/20261105-clientes-288'


def exchange(a, b):
    libc = ctypes.CDLL(None, use_errno=True)
    result = libc.renameat2(-100, str(a).encode(), -100, str(b).encode(), 2)
    if result != 0:
        raise OSError(ctypes.get_errno(), 'Atomic directory exchange failed')


def health():
    for path in ['health', 'readiness']:
        with urllib.request.urlopen('http://127.0.0.1:3000/' + path, timeout=10) as response:
            assert response.status == 200


def publish(archive, digest, commit):
    assert re.fullmatch('[0-9a-f]{40}', commit), 'Expected full Git commit'
    assert re.fullmatch('[0-9a-f]{64}', digest), 'Expected SHA256'
    assert (ROOT / 'current').resolve() == EXPECTED, 'Live application release changed'
    assert hashlib.sha256(archive.read_bytes()).hexdigest() == digest, 'Archive checksum mismatch'
    target = EXPECTED / 'apps/web/dist'
    candidate = target.with_name('dist.panel-' + commit[:12])
    assert target.is_dir() and not target.is_symlink() and not candidate.exists()
    config = Path('/home/ubuntu/.config/pulso/runtime.env')
    config_hash = hashlib.sha256(config.read_bytes()).digest()
    api_pid = subprocess.check_output(['systemctl', '--user', 'show', 'pulso-api.service', '-p', 'MainPID'])
    health()
    candidate.mkdir()
    with tarfile.open(archive) as bundle:
        for member in bundle.getmembers():
            assert member.isfile() or member.isdir(), 'Only regular files allowed'
            assert not Path(member.name).is_absolute() and '..' not in Path(member.name).parts
        bundle.extractall(candidate, filter='data')
    html = (candidate / 'index.html').read_text()
    assert 'data-theme="light"' in html
    assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', html)
    assert assets and all((candidate / asset.lstrip('/')).is_file() for asset in assets)
    # Existing open tabs can finish loading their previous hashed assets.
    for old in (target / 'assets').iterdir():
        if old.is_file() and not (candidate / 'assets' / old.name).exists():
            shutil.copy2(old, candidate / 'assets' / old.name)
    exchange(target, candidate)
    try:
        with urllib.request.urlopen('http://127.0.0.1:4173/', timeout=10) as response:
            assert response.read().decode() == html, 'Panel did not serve candidate'
        for asset in assets:
            with urllib.request.urlopen('http://127.0.0.1:4173' + asset, timeout=10) as response:
                assert response.status == 200
        health()
        assert hashlib.sha256(config.read_bytes()).digest() == config_hash
        assert subprocess.check_output(['systemctl', '--user', 'show', 'pulso-api.service', '-p', 'MainPID']) == api_pid
    except Exception:
        exchange(target, candidate)
        raise
    report = {'status': 'published', 'panelCommit': commit, 'archiveSha256': digest,
              'applicationRelease': str(EXPECTED), 'rollbackDirectory': str(candidate),
              'assets': assets, 'apiRestarted': False, 'runtimeConfiguration': 'unchanged'}
    (ROOT / ('panel-' + commit[:12] + '.json')).write_text(json.dumps(report, indent=2))
    print(json.dumps(report))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('archive', type=Path)
    parser.add_argument('sha256')
    parser.add_argument('commit')
    args = parser.parse_args()
    with (ROOT / '.panel-appearance.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        publish(args.archive, args.sha256, args.commit)
