import type { Server } from 'node:http';

/**
 * The development servers have no sign-in, and one of them runs the developer's
 * component with the developer's token. So they answer this computer only,
 * unless the developer asks for another address with `--host`.
 */
export const LOCAL_HOST = '127.0.0.1';

export const HOST_OPTION = [
  '--host <address>',
  'Address to listen on. Anything but this computer lets others on your network use the server',
  LOCAL_HOST,
] as const;

const isThisComputer = (host: string) =>
  host === 'localhost' || host === '::1' || /^127\./.test(host);

/** Without a host, Node listens on every network the computer is connected to. */
export function listenOn(
  server: Server,
  port: number,
  host: string,
  onListening: () => void,
): void {
  server.listen(port, host, () => {
    if (!isThisComputer(host)) {
      console.warn(
        `Warning: anyone who can reach ${host}:${port} on your network can use this server. It has no sign-in.`,
      );
    }
    onListening();
  });
}
