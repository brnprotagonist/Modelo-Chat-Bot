"""Authorized Clientes rollout, reusing the verified OCI deployment operations."""
from pathlib import Path
import re
import sys

NAME = '20261105-clientes-288'
CODE = '5e5a398b46f4200a2bebb5d8b1a46471ec53ebbd'
SOURCE = Path('/home/ubuntu/pulso/releases') / NAME / 'scripts/publish-crm.py'

if len(sys.argv) != 2 or sys.argv[1] not in ('inspect', 'prepare', 'backup', 'cutover', 'verify'):
    raise SystemExit('Choose inspect, prepare, backup, cutover or verify')

source = SOURCE.read_text()
for name, value in {
    'NAME': repr(NAME),
    'CODE': repr(CODE),
    'PREVIOUS': "ROOT / 'releases/20261103-crm-kanban-interaction-283'",
}.items():
    source, count = re.subn(r'^' + name + r' = .*$', name + ' = ' + value, source, count=1, flags=re.M)
    if count != 1:
        raise RuntimeError('Deployment helper contract changed')
exec(compile(source, str(SOURCE), 'exec'), {'__name__': '__main__', '__file__': str(SOURCE)})
