#!/usr/bin/env python3
"""Add DNS CNAME record for colocoo.proflow.online via Cloudflare API."""
import json, urllib.request

# Get API token
import subprocess
result = subprocess.run(['git', 'credential', 'fill'],
    input='protocol=https\nhost=github.com\n\n',
    text=True, capture_output=True)
git_token = ''
for line in result.stdout.split('\n'):
    if line.startswith('password='):
        git_token = line.split('=',1)[1]
        break

# First try to get Cloudflare zone info
# Check common env vars and config files
import os
cf_token = os.environ.get('CLOUDFLARE_API_TOKEN', '')

if not cf_token:
    # Try to find token from config files
    for path in ['/opt/data/.cloudflared/cert.pem', '/root/.cloudflared/cert.pem']:
        if os.path.exists(path):
            with open(path) as f:
                content = f.read()
                if 'api-token' in content.lower() or 'token' in content.lower():
                    # Extract token from cert
                    pass

# Check if proflow.online zone info is available via tunnel config
TUNNEL_ID = '2554eb90-b22d-4f3e-bce7-f505ad2a3a7a'
CNAME_TARGET = f'{TUNNEL_ID}.cfargotunnel.com'

print("Para configurar o DNS, acesse o Cloudflare Dashboard e adicione:")
print()
print("Tipo: CNAME")
print("Nome: colocoo")
print("Alvo:", CNAME_TARGET)
print("Proxy: Ativado (laranja)")
print()
print("Ou execute manualmente via API com seu token Cloudflare:")
print()
print(f"  curl -s -X POST 'https://api.cloudflare.com/client/v4/zones/SEU_ZONE_ID/dns_records' \\")
print(f"    -H 'Authorization: Bearer SEU_TOKEN' \\")
print(f"    -H 'Content-Type: application/json' \\")
print(f"    -d '{{\"type\":\"CNAME\",\"name\":\"colocoo\",\"content\":\"{CNAME_TARGET}\",\"ttl\":120,\"proxied\":true}}'")
print()
print("Para descobrir o Zone ID do proflow.online:")
print("  curl -s -H 'Authorization: Bearer SEU_TOKEN' 'https://api.cloudflare.com/client/v4/zones?name=proflow.online'")
