import type { AddressInfo, Socket } from 'node:net';
import { connect, createServer } from 'node:net';

export type Proxy = { readonly port: number; readonly close: () => void };

// setTimeout keeps the order of equal delays, so the chunks arrive in order.
const forward = (from: Socket, to: Socket, delay: number): void => {
  from.on('data', (chunk) => setTimeout(() => to.write(chunk), delay));
  from.on('close', () => setTimeout(() => to.destroy(), delay));
  from.on('error', () => to.destroy());
};

/** A TCP proxy that adds a round trip to every command, as a database in another machine does. */
export const startProxy = (host: string, port: number, roundTrip: number): Promise<Proxy> =>
  new Promise((resolve, reject) => {
    const server = createServer((client) => {
      const database = connect(port, host);
      client.setNoDelay(true);
      database.setNoDelay(true);
      forward(client, database, roundTrip / 2);
      forward(database, client, roundTrip / 2);
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({ port: address.port, close: () => server.close() });
    });
  });
