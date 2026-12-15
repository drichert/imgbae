# Local network access and default-deny exposure

The current development environment is not a hardened production server. It is intended for a trusted home LAN only.

## Defaults

- Web interface (Vite): binds to `127.0.0.1:5173` unless `IMGBAE_WEB_HOST` selects a specific private LAN IPv4 address.
- Fastify API: binds to `127.0.0.1:3001` unless explicitly configured. Keep it on loopback; Vite proxies `/api` to it.
- Both processes reject wildcard and public-address host bindings. Hostnames and public IPs are not accepted. `::1` is accepted for local-only use.
- Neither process configures router port forwarding, UPnP, a public proxy, or a cloud tunnel.
- Without [password protection](../README.md#password-protection), anyone who can connect can view images and metadata. Enable it and use HTTPS before sharing access. Do not share with an untrusted LAN.
- Set `deleteRoots` in the JSON config or `IMGBAE_DELETE_ROOTS` in the environment to enable deletion for specific roots. Anyone with API access can delete images in those roots.

## Trusted-LAN development access

1. Identify the machine's private LAN IPv4 address (for example, `192.168.1.50`).
2. Run `IMGBAE_ROOT=/absolute/path/to/images IMGBAE_WEB_HOST=192.168.1.50 npm run dev`.
3. Open `http://192.168.1.50:5173` on another device on that LAN. Leave `IMGBAE_HOST` unset so the API stays on loopback.
4. If a host firewall is enabled, permit inbound TCP 5173 only from the trusted LAN CIDR, not from all sources. Do not create router port forwarding or UPnP exceptions.
5. On a separate network (such as cellular), the service should not respond. This is a manual deployment check, not a security guarantee.

Binding to a private interface is **not** itself source-IP authorization. NAT port forwarding can make a private interface publicly reachable. A reverse proxy or VPN can also change what appears local. The router and firewall must enforce the network boundary. An application IP allowlist may be useful later but is not a substitute for authentication.

## HTTPS

`scripts/setup-ssl.sh [host-or-ip ...]` creates a private CA and a server certificate (default folder `~/.local/share/imgbae/ssl`, or `IMGBAE_SSL_DIR`). Run it with the LAN IP or hostname clients will use. HTTPS encrypts traffic only; it is not authentication.

- **Browsers and devices:** import `ca.pem` (the CA certificate, never `ca-key.pem` or `key.pem`) as a trusted authority. Chrome/Edge on Linux: Settings > Privacy and security > Security > Manage certificates > Authorities > Import, tick "Trust this certificate for identifying websites". Firefox: Settings > Privacy & Security > View Certificates > Authorities > Import, tick "Trust this CA to identify websites". macOS: add to Keychain Access and set to Always Trust. Android/iOS: install it as a CA certificate (iOS also needs enabling under Certificate Trust Settings).
- **`npm run dev`:** Vite serves HTTPS automatically when `cert.pem` and `key.pem` exist in that folder.
- **nginx in front of the built app** (API run with `node apps/api/dist/server.js`, for example from systemd, on loopback): serve `apps/web/dist` statically and proxy `/api/`. Use the same certificate:

```nginx
server {
    listen 80;
    server_name _;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name _;

    ssl_certificate     /home/USER/.local/share/imgbae/ssl/cert.pem;
    ssl_certificate_key /home/USER/.local/share/imgbae/ssl/key.pem;

    allow 127.0.0.1;
    allow 192.168.0.0/24;   # your trusted LAN
    deny all;

    root /var/www/imgbae;   # e.g. a symlink to apps/web/dist
    location / { try_files $uri $uri/ /index.html; }

    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;   # keeps /api/status/stream (server-sent events) live
        proxy_read_timeout 300s;
    }
}
```

Check with `sudo nginx -t`, then reload. Keep `ca-key.pem` private: anyone holding it can issue certificates your devices trust. Rerun the script to add hosts or renew the server certificate (valid 825 days).

## Permanent image deletion (opt-in)

The viewer asks for confirmation before deleting an image. The API accepts deletion requests from any client that can reach it. Enable deletion only on a trusted network. See the [configuration example](../README.md#opt-in-permanent-image-deletion).

The DELETE route re-checks canonical paths, image file type, permitted roots and file size/modification time before unlinking. Directories and symlink aliases are refused. Filesystem path checks cannot provide an atomic defense against a malicious local process replacing directories between verification and unlink; run imgbae under a minimally privileged OS account and only permit writes to intended directories.

## Future destructive operations

Before rename, move, batch edits or metadata writes become available over LAN:

- Require real authentication and per-request authorization (not just checking an HTTP Origin header).
- Restrict write operations to explicitly permitted library roots, and re-check file identities and symlink boundaries immediately before mutation.
- Require specific confirmation for permanent deletions; never silently send to trash or perform overwrites.
- Keep the API bound to loopback behind a deliberately configured authenticated frontend or gateway.
- Include tests for unauthorized access, cross-root traversal, symlinks, and destructive action confirmation.

## Verification checklist (manual)

- [ ] Default dev processes listen only on 127.0.0.1.
- [ ] Setting `IMGBAE_WEB_HOST` to the machine's specific private IPv4 binds only that interface.
- [ ] `IMGBAE_WEB_HOST=0.0.0.0` and `IMGBAE_HOST=0.0.0.0` fail with a clear error.
- [ ] An ordinary browser on the trusted LAN can browse images only after explicit LAN binding.
- [ ] A client outside the trusted LAN cannot reach the service under the configured router/firewall rules.
- [ ] With no enabled delete roots, DELETE /api/image is denied.
- [ ] With deletion enabled, non-allowlisted roots, symlink aliases, directories and stale file snapshots are rejected.
- [ ] A confirmed deletion removes only the selected image and updates the gallery.

These items require testing on the actual deployment machine and network. A code review alone is not proof that the router/firewall is correctly configured.
