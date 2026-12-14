import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { CallbackListener } from "../login/index.ts";

/**
 * The redirect target of `login`: an HTTP listener on 127.0.0.1 (never "localhost", which can
 * resolve to another address) on a port that the system picks (RFC 8252 7.3, 8.3).
 */
export function loopbackListener(): CallbackListener {
  return {
    listen(path, onCallback) {
      const server = createServer((request, response) => {
        const url = new URL(request.url ?? "/", "http://127.0.0.1");
        const headers = {
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
          connection: "close",
        };
        if (request.method !== "GET" || url.pathname !== path) {
          response.writeHead(404, { ...headers, "content-type": "text/plain; charset=utf-8" });
          response.end("Not found\n");
          return;
        }
        const answer = onCallback(url.searchParams);
        response.writeHead(answer.status, {
          ...headers,
          "content-type": "text/html; charset=utf-8",
        });
        response.end(answer.page);
      });
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.off("error", reject);
          resolve({
            port: (server.address() as AddressInfo).port,
            close: () =>
              new Promise<void>((done) => {
                server.close(() => done());
                server.closeAllConnections();
              }),
          });
        });
      });
    },
  };
}
