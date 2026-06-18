#!/usr/bin/env python3
"""Debug token reading."""
with open('/opt/data/.git-credentials') as f:
    content = f.read()
    print("File length:", len(content))
    print("Lines:", content.count('\n'))
    for line in content.strip().split('\n'):
        if 'mariomcj' in line:
            parts = line.strip().split(':')
            print("Parts:", len(parts))
            print("Protocol:", parts[0])
            # The token is between 2nd ':' and '@'
            # Protocol://user:token@host
            token_part = parts[2].split('@')[0]
            print("Token length:", len(token_part))
            print("Token starts with:", token_part[:10])
            print("Token ends with:", token_part[-4:])
