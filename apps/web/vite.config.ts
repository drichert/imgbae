import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { apiAddress, permittedBindHost, readConfig } from '../api/src/config.js';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { env } from 'node:process';

const host = env.IMGBAE_WEB_HOST?.trim() || '127.0.0.1';
if (!permittedBindHost(host)) {
  throw new Error('IMGBAE_WEB_HOST must be loopback or a specific private IPv4 address (not 0.0.0.0 or a public address).');
}

const api = apiAddress(readConfig());
const apiHost = api.host === '::1' ? '[::1]' : api.host;

// scripts/setup-ssl.sh writes cert.pem and key.pem here; HTTPS is used when both exist.
const sslDir = env.IMGBAE_SSL_DIR?.trim() || join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'imgbae', 'ssl');
const certFile = join(sslDir, 'cert.pem');
const keyFile = join(sslDir, 'key.pem');
const https = existsSync(certFile) && existsSync(keyFile) ? { cert: readFileSync(certFile), key: readFileSync(keyFile) } : undefined;

export default defineConfig({
  plugins: [react()],
  server: {
    host,
    port: 5173,
    strictPort: true,
    https,
    proxy: { '/api': { target: `http://${apiHost}:${api.port}`, xfwd: true } },
  },
});
