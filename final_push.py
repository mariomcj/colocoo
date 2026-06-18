#!/usr/bin/env python3
"""Push colocoo to GitHub."""
import subprocess, urllib.request, os, base64

os.chdir('/opt/data/colocoo')

# Find working token
with open('/opt/data/.git-credentials') as f:
    tokens = [line.strip().split('//',1)[1].split(':',1)[1].split('@')[0] for line in f]

working_token = None
for token in tokens:
    try:
        auth = base64.b64encode((f'mariomcj:{token}').encode()).decode()
        req = urllib.request.Request('https://api.github.com/user',
            headers={'Authorization': f'Basic {auth}'})
        urllib.request.urlopen(req)
        working_token = token
        break
    except:
        continue

if not working_token:
    print("ERRO: token nao funciona")
    exit(1)

# Re-commit (need to add again since we removed files)
subprocess.run(['git', 'add', '-A'])
subprocess.run(['git', 'commit', '-m', 'Initial commit - Conversor de Coordenadas e Consulta de Rodovias'])

# Push
remote_url = f'https://mariomcj:{working_token}@github.com/mariomcj/colocoo.git'
subprocess.run(['git', 'remote', 'set-url', 'origin', remote_url])
push = subprocess.run(['git', 'push', '-u', 'origin', 'main'], capture_output=True, text=True)
if push.returncode == 0:
    print("OK: github.com/mariomcj/colocoo")
else:
    print("ERRO:", push.stderr[:200])
    exit(1)

subprocess.run(['git', 'remote', 'set-url', 'origin', 'https://github.com/mariomcj/colocoo.git'])
