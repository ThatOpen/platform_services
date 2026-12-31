import { readFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { checkCaller } from './local-caller';

const ask = (
  headers: Record<string, string>,
  options: { apiUrl?: string; host?: string; allowOrigin?: string[] } = {},
) =>
  checkCaller(
    { headers: { host: 'localhost:4001', ...headers } } as unknown as IncomingMessage,
    { host: '127.0.0.1', ...options },
  );

const PLATFORM = 'https://platform.thatopen.com';

describe('who the development servers answer', () => {
  it.each([
    ['a program that is not a browser', {}],
    ['the platform', { origin: PLATFORM }],
    ['the development platform', { origin: 'https://dev.platform.thatopen.com' }],
    ['a page of this computer', { origin: 'http://localhost:5173' }],
    ['a published app, whose frame has no origin', { origin: 'null', referer: `${PLATFORM}/` }],
    ['this server, opened in a tab', { 'sec-fetch-site': 'none' }],
  ])('answers %s', (_, headers) => {
    expect(ask(headers).allowed).toBe(true);
  });

  it.each([
    ['another site', { origin: 'https://example.com' }],
    ['a site named like ours', { origin: 'https://thatopen.com.example.com' }],
    ['another whose name ends like ours', { origin: 'https://notthatopen.com' }],
    ['ours without https', { origin: 'http://platform.thatopen.com' }],
    ['a frame of another site', { origin: 'null', referer: 'https://example.com/' }],
    ['a frame that does not say whose it is', { origin: 'null' }],
    ['another site that takes the bundle as a script', { 'sec-fetch-site': 'cross-site' }],
    ['a site whose own name points here', { host: 'example.com:4001' }],
    ['that site, called a page of itself', { host: 'example.com:4001', origin: 'http://example.com:4001' }],
  ])('refuses %s', (_, headers) => {
    const { allowed, cors } = ask(headers);
    expect(allowed).toBe(false);
    expect(cors).toEqual({});
  });

  it('answers an install of the platform the developer is signed in to', () => {
    const origin = 'https://platform.example.org';
    expect(ask({ origin }).allowed).toBe(false);
    expect(ask({ origin }, { apiUrl: `${origin}/api` }).allowed).toBe(true);
  });

  it('answers by the address or the name it was asked to listen on', () => {
    expect(ask({ host: '192.168.1.20:4001' }, { host: '0.0.0.0' }).allowed).toBe(true);
    expect(ask({ host: 'my-pc:4001' }, { host: 'my-pc' }).allowed).toBe(true);
  });

  it('answers another page the developer names, and that one only', () => {
    const allowOrigin = ['https://app.example.com/'];
    expect(ask({ origin: 'https://app.example.com' }, { allowOrigin }).allowed).toBe(true);
    expect(ask({ origin: 'https://other.example.com' }, { allowOrigin }).allowed).toBe(false);
  });

  it('lets the page it answers read the answer, and no other', () => {
    expect(ask({ origin: PLATFORM }).cors).toMatchObject({
      'Access-Control-Allow-Origin': PLATFORM,
      Vary: 'Origin',
    });
  });

  it.each(['local-server', 'serve'])('%s checks before anything else, and opens to nobody', (name) => {
    const source = readFileSync(new URL(`../commands/${name}.ts`, import.meta.url), 'utf8');
    expect(source).toContain('checkCaller(req');
    expect(source).not.toMatch(/Allow-Origin'?[:,]\s*'\*'/);
    expect(source).not.toMatch(/origin: '\*'/);
  });
});
