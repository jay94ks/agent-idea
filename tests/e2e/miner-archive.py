"""Exercise the packager on copies only, including a rehashed corrupt model."""
import json
import runpy
import tempfile
from pathlib import Path
from zipfile import ZipFile

pkg = runpy.run_path(str(Path(__file__).resolve().parents[2] / 'examples/miner/desktop/package.py'))
names = pkg['asset_names']()
check = pkg['verify_archive']
check(pkg['ARCHIVE'], names)
with ZipFile(pkg['ARCHIVE']) as original:
    source = {name: original.read(name) for name in original.namelist()}
    if any('mio' in name.lower() for name in source):
        raise AssertionError('retired companion in ZIP')
    for name in ('index.html', 'ui.js', 'style.css', 'luna-avatar.js', 'rover-3d.js', 'WINDOWS.md'):
        content = source[name].decode('utf-8').lower()
        if 'mio' in content or '미오' in content:
            raise AssertionError('retired companion in ' + name)


def reject(case, change, expected, *, rehash=True):
    files = dict(source)
    change(files)
    if rehash:
        files.pop(pkg['MANIFEST'])
        files[pkg['MANIFEST']] = json.dumps(pkg['manifest'](files)).encode()
    with tempfile.TemporaryDirectory() as folder:
        archive = Path(folder) / 'test.zip'
        with ZipFile(archive, 'w') as output:
            for name, data in files.items():
                output.writestr(name, data)
        try:
            check(archive, names)
        except ValueError as exc:
            if expected not in str(exc):
                raise
            print('Rejected', case, str(exc))
        else:
            raise AssertionError('Unexpected acceptance of ' + case)


def alter_model(files):
    data = bytearray(files[pkg['MODEL']])
    data[-1] ^= 1
    files[pkg['MODEL']] = bytes(data)


reject('missing slicer', lambda f: f.pop('mesh-slicer.js'), 'allowlist')
reject('retired portrait', lambda f: f.update({'assets/mio-v3.png': f['assets/luna-v3.png']}), 'allowlist')
reject('rehashed changed GLB', alter_model, 'sidecar bytes differ')
reject('stale HUD', lambda f: f.update({'style.css': b'/* changed */'}), 'stale packaged file')
reject('bad manifest', alter_model, 'do not match manifest', rehash=False)
reject('fake launcher', lambda f: f.update({pkg['EXE']: b'invalid'}), 'DOS header')
