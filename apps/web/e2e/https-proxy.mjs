/**
 * HTTPS in front of the test server, as Caddy does in production. Safari's engine
 * refuses the app's `Secure` cookies over http, also on localhost. Tests only: the
 * certificate is made on the spot (.github/workflows/e2e.yml).
 *
 *   node apps/web/e2e/https-proxy.mjs <https port> <http port> <folder with key.pem and cert.pem>
 */
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";

const [listen, target, folder] = process.argv.slice(2);

https
  .createServer(
    {
      key: readFileSync(`${folder}/key.pem`),
      cert: readFileSync(`${folder}/cert.pem`),
    },
    (request, response) => {
      const forwarded = http.request(
        {
          host: "127.0.0.1",
          port: Number(target),
          method: request.method,
          path: request.url,
          headers: { ...request.headers, "x-forwarded-proto": "https" },
        },
        (answer) => {
          response.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
          answer.pipe(response);
        },
      );
      forwarded.on("error", () => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
      response.on("close", () => forwarded.destroy());
      request.pipe(forwarded);
    },
  )
  .listen(Number(listen), "127.0.0.1");
