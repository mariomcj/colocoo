#!/usr/bin/env python3
"""Create GitHub repo and push colocoo project."""
import subprocess, json, urllib.request, os

# Get GitHub token
result = subprocess.run(['git', 'credential', 'fill'],
    input='protocol=https\nhost=github.com\n\n',
    text=True, capture_output=True)
token = ''
for line in result.stdout.split('\n'):
    if line.startswith('password='):
        token = line.split('=',1)[1]
        break

if not token:
    print("ERRO: token nao encontrado")
    exit(1)

# Create repo
print("Criando repositorio 'colocoo' no GitHub...")
req = urllib.request.Request(
    'https://api.github.com/user/repos',
    data=json.dumps({
        'name': 'colocoo',
        'description': 'Conversor de Coordenadas e Consulta de Rodovias - DNIT/PR',
        'private': False
    }).encode(),
    headers={
        'Authorization': f'token {token}',
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json'
    }
)

try:
    resp = urllib.request.urlopen(req)
    data = json.loads(resp.read())
    print(f"Repo criado: {data.get('clone_url')}")
    clone_url = data['clone_url']
except urllib.error.HTTPError as e:
    err = json.loads(e.read())
    print(f"Erro: {err}")
    if err.get('errors') and 'already exists' in str(err):
        print("Repo ja existe, usando existente...")
        clone_url = f'https://mariomcj:{token}@github.com/mariomcj/colocoo.git'
    else:
        exit(1)

# Initialize git in colocoo dir
os.chdir('/opt/data/colocoo')
if os.path.exists('.git'):
    subprocess.run(['rm', '-rf', '.git'])

subprocess.run(['git', 'init', '-b', 'main'])
subprocess.run(['git', 'remote', 'add', 'origin', clone_url])

# Remove node_modules if exists
if os.path.exists('node_modules'):
    subprocess.run(['rm', '-rf', 'node_modules'])

# Add and commit
subprocess.run(['git', 'add', '.'])
subprocess.run(['git', 'commit', '-m', 'Initial commit - Conversor de Coordenadas e Consulta de Rodovias'])

# Push
print("Enviando para GitHub...")
push = subprocess.run(['git', 'push', '-u', 'origin', 'main'], capture_output=True, text=True)
if push.returncode == 0:
    print(f"✅ Projeto enviado com sucesso para: {clone_url}")
else:
    print(f"Erro no push: {push.stderr}")

print("Feito!")
