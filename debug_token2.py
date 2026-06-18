#!/usr/bin/env python3
"""Check all tokens."""
with open('/opt/data/.git-credentials') as f:
    content = f.read()
    for line in content.strip().split('\n'):
        parts = line.strip().split(':')
        protocol = parts[0]
        user = parts[1]
        token_and_host = parts[2]
        token = token_and_host.split('@')[0]
        host = token_and_host.split('@')[1] if '@' in token_and_host else token_and_host
        print(f"  {protocol}://{user}:{token[:10]}...@{host}")
