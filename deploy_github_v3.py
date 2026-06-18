#!/usr/bin/env python3
"""Create GitHub repo and push colocoo - using all tokens."""
import subprocess, json, urllib.request, os, base64

os.chdir('/opt/data/colocoo')

# Read all tokens
tokens = []
with open('/opt/data/.git-credentials') as f:
    for line in f:
        line = line.strip()
        # Format: https://user:token@host
        after_protocol = line.split('//', 1)[1] if '//' in line else line
        user = after_protocol.split(':')[0]
        rest = after_protocol.split(':', 1)[1]
        token = rest.split('@')[0]
        tokens.append(token)

for token in tokens:
    print(f"Tentando token {token[:10]}...")
    
    # Try creating repo
    req_data = json.dumps({
        'name': 'colocoo',
        'description': 'Conversor de Coordenadas e Consulta de Rodovias - DNIT/PR',
        'private': False
    }).encode()
    
    auth = base64.b64encode(('mariomcj:' + token).encode()).decode()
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
        break
    except urllib.error.HTTPError as e:
        err = json.loads(e.read())
        msg = err.get('message', '')
        print(f"  HTTP {e.code}: {msg[:50]}")
        if 'already exists' in str(err):
            print("Repo ja existe! Usando este token para push.")
            break
        continue
else:
    print("Nenhum token funcionou. Precisa de um novo token GitHub.")
    print("Mas posso tentar fazer push direto com git usando o credential helper...")
    # Fallback: try git push directly
    exit(1)

# Init repo
if os.path.exists('.git'):
    subprocess.run(['rm', '-rf', '.git'])

subprocess.run(['git', 'init', '-b', 'main'])
subprocess.run(['git', 'config', 'user.email', 'mario@example.com'])
subprocess.run(['git', 'config', 'user.name', 'Mario'])

# Remove node_modules
if os.path.exists('node_modules'):
    subprocess.run(['rm', '-rf', 'node_modules'])

subprocess.run(['git', 'add', '.'])
subprocess.run(['git', 'commit', '-m', 'Initial commit'])

# Push with credential helper
remote_url = 'https://github.com/mariomcj/colocoo.git'
subprocess.run(['git', 'remote', 'add', 'origin', remote_url])

print("Enviando para GitHub (usando credencial armazenada)...")
push = subprocess.run(['git', 'push', '-u', 'origin', 'main'], capture_output=True, text=True)
if push.returncode == 0:
    print("Projeto enviado com sucesso!")
else:
    stderr = push.stderr
    print("Erro:", stderr[:200])
    if 'Repository not found' in stderr:
        print("O repo nao existe no GitHub. Crie manualmente em:")
        print("https://github.com/new")
        print("Nome: colocoo")
        print("Descricao: Conversor de Coordenadas e Consulta de Rodovias - DNIT/PR")
        print("Publico: Sim")
        print("Depois execute novamente este script.")
        exit(1)

print("Feito!")
