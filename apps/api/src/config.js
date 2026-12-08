// @ts-check
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

/** @param {string} text @param {string} source */
export function parseJson(text, source) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(source + ' must contain valid JSON.');
  }
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function readConfig() {
  const path = process.env.IMGBAE_CONFIG;
  if (path === undefined) return {};
  if (!isAbsolute(path)) throw new Error('IMGBAE_CONFIG must be an absolute path to a JSON config file.');
  const config = parseJson(readFileSync(path, 'utf8'), path);
  if (!isObject(config)) throw new Error(path + ' must contain a JSON object.');
  return config;
}

/** @param {string} host */
export function permittedBindHost(host) {
  if (host === '::1') return true;
  if (isIP(host) !== 4) return false;
  const [a, b] = host.split('.').map(Number);
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168);
}

/** @param {Record<string, unknown>} config */
export function apiAddress(config) {
  const envHost = process.env.IMGBAE_HOST?.trim();
  const envPort = process.env.IMGBAE_PORT;
  const host = envHost || (config.host === undefined ? '127.0.0.1' : config.host);
  const port = envPort ? Number(envPort) : config.port === undefined ? 3001 : config.port;
  if (typeof host !== 'string' || !permittedBindHost(host)) {
    throw new Error((envHost ? 'IMGBAE_HOST' : 'Config host') + ' must be loopback or a specific private IPv4 address.');
  }
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error((envPort ? 'IMGBAE_PORT' : 'Config port') + ' must be an integer between 1 and 65535.');
  }
  return { host, port };
}

/** @param {Record<string, unknown>} config @param {ReadonlyMap<string, unknown>} roots @returns {Set<string>} */
export function resolveDeleteRoots(config, roots) {
  const override = process.env.IMGBAE_DELETE_ROOTS;
  const source = override === undefined ? 'Config deleteRoots' : 'IMGBAE_DELETE_ROOTS';
  const names = override === undefined ? config.deleteRoots : parseJson(override, source);
  if (names === undefined) return new Set();
  if (!Array.isArray(names) || names.some(name => typeof name !== 'string' || !roots.has(name))) {
    throw new Error(source + ' must be an array of configured library root names (use "" for IMGBAE_ROOT).');
  }
  return new Set(names);
}

/** @param {Record<string, unknown>} config */
export function resolveTagsFile(config) {
  const envFile = process.env.IMGBAE_TAGS_FILE;
  const file = envFile || config.tagsFile;
  if (file === undefined) {
    const data = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
    return join(data, 'imgbae', 'tags.json');
  }
  if (typeof file !== 'string' || !isAbsolute(file)) {
    throw new Error((envFile ? 'IMGBAE_TAGS_FILE' : 'Config tagsFile') + ' must be an absolute file path.');
  }
  return file;
}
