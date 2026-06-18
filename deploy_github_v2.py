#!/usr/bin/env python3
"""Create GitHub repo and push colocoo project."""
import subprocess, json, urllib.request, os, base64

os.chdir('/opt/data/colocoo')

# Get token
token = None
with open('/opt/data/.git-credentials') as f:
    for line in f:
        if 'mariomcj' in line:
            token = line.strip().split(':')[2].split('@')[0]

if not token:
    print("ERRO: token nao encontrado")
    exit(1)

# Create repo
print("Criando repositorio 'colocoo' no GitHub...")
req_data = json.dumps({
    'name': 'colocoo',
    'description': 'Conversor de Coordenadas e Consulta de Rodovias - DNIT/PR',
    'private': False
}).encode()

auth = base64.b64encode('mariomcj:'.encode() + token.encode()).decode()
req = urllib.request.Request(
    'https://api.github.com/user/repos',
    data=req_data,
    headers={
        'Authorization': f'Basic {auth}',
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json'
    }
)

try:
    resp = urllib.request.urlopen(req)
    data = json.loads(resp.read())
    print("Repo criado:", data.get('html_url'))
except urllib.error.HTTPError as e:
    err = json.loads(e.read())
    print("HTTP", e.code, ":", err.get('message'))
    if 'already exists' not in str(err):
        exit(1)
    print("Repo ja existe")

# Init git in colocoo dir
if os.path.exists('.git'):
    subprocess.run(['rm', '-rf', '.git'])

subprocess.run(['git', 'init', '-b', 'main'])
subprocess.run(['git', 'config', 'user.email', 'mario@example.com'])
subprocess.run(['git', 'config', 'user.name', 'Mario'])

# Add and commit
if os.path.exists('node_modules'):
    subprocess.run(['rm', '-rf', 'node_modules'])

subprocess.run(['git', 'add', '.'])
subprocess.run(['git', 'commit', '-m', 'Initial commit'])

# Push
remote_url = 'https://mariomcj:' + token + '@github.com/mariomcj/colocoo.git'
subprocess.run(['git', 'remote', 'add', 'origin', remote_url])

print("Enviando para GitHub...")
push = subprocess.run(['git', 'push', '-u', 'origin', 'main'], capture_output=True, text=True)
if push.returncode == 0:
    print("Projeto enviado com sucesso!")
else:
    print("Erro:", push.stderr[:300])

# Clean remote URL
subprocess.run(['git', 'remote', 'set-url', 'origin', 'https://github.com/mariomcj/colocoo.git'])
print("URL remota limpa")
print("Feito!")
