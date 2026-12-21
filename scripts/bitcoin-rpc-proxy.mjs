#!/usr/bin/env node
/**
 * A tiny proxy that puts Bitcoin Core's RPC credentials on the request, so the
 * wallet can talk to it on http://127.0.0.1:18332 without a credential in the URL
 * (the wallet refuses those on purpose).
 *
 *   bitcoind -regtest -rpcuser=dev -rpcpassword=dev -rpcport=18443 &
 *   node scripts/bitcoin-rpc-proxy.mjs 18332 18443 dev dev &
 *
 * For a real node, prefer a proxy you already trust, or run Core behind your own
 * authenticated reverse proxy.
 */
import { createServer, request } from 'node:http';

const [, , listenPort = '18332', targetPort = '18443', user = 'dev', password = 'dev'] = process.argv;
const auth = 'Basic ' + Buffer.from(`${user}:${password}`).toString('base64');

const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const upstream = request(
      { host: '127.0.0.1', port: Number(targetPort), path: req.url ?? '/', method: req.method, headers: { ...req.headers, authorization: auth, host: `127.0.0.1:${targetPort}` } },
      (up) => {
        res.writeHead(up.statusCode ?? 502, { ...up.headers, 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' });
        up.pipe(res);
      },
    );
    upstream.on('error', (err) => {
      res.writeHead(502, { 'content-type': 'text/plain' });
      res.end(`proxy error: ${err.message}`);
    });
    upstream.end(Buffer.concat(chunks));
  });
});

server.listen(Number(listenPort), '127.0.0.1', () => {
  process.stdout.write(`bitcoin rpc proxy on http://127.0.0.1:${listenPort} -> 127.0.0.1:${targetPort}\n`);
});
