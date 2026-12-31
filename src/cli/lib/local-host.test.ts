import { createServer, get, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listenOn, LOCAL_HOST } from './local-host';

const servers: Server[] = [];

const start = (host: string) =>
  new Promise<number>((resolve) => {
    const server = createServer((_, res) => res.end('ok'));
    servers.push(server);
    listenOn(server, 0, host, () =>
      resolve((server.address() as AddressInfo).port),
    );
  });

const answers = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const request = get({ host, port, timeout: 2000 }, (res) => {
      res.resume();
      resolve(true);
    });
    request.on('error', () => resolve(false));
    request.on('timeout', () => request.destroy());
  });

const networkAddress = Object.values(networkInterfaces())
  .flat()
  .find((entry) => entry?.family === 'IPv4' && !entry.internal)?.address;

afterEach(() => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) server.close();
});

describe('the development servers', () => {
  it('answer this computer, by either name', async () => {
    const port = await start(LOCAL_HOST);
    expect(await answers('127.0.0.1', port)).toBe(true);
    expect(await answers('localhost', port)).toBe(true);
  });

  it.skipIf(!networkAddress)('do not answer the network', async () => {
    const port = await start(LOCAL_HOST);
    expect(await answers(networkAddress!, port)).toBe(false);
  });

  it.skipIf(!networkAddress)('answer it when asked to, and say so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const port = await start('0.0.0.0');
    expect(await answers(networkAddress!, port)).toBe(true);
    expect(warn).toHaveBeenCalledOnce();
  });

  it.each(['local-server', 'serve'])('%s never listens without a host', (name) => {
    const source = readFileSync(new URL(`../commands/${name}.ts`, import.meta.url), 'utf8');
    expect(source).toContain('listenOn(server, port, opts.host');
    expect(source).not.toMatch(/\bserver\.listen\(/);
  });
});
