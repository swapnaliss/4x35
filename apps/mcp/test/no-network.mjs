// P-MCP-3 preload (`node --import ./test/no-network.mjs dist/server.js`): any attempt to open a
// network connection or resolve a host name throws, so a tool that reached for the network would
// fail its call. Loaded before the server's own modules.
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

const blocked = (what) => () => {
  throw new Error(`P-MCP-3: network access attempted (${what})`);
};

net.connect = blocked("net.connect");
net.createConnection = blocked("net.createConnection");
net.Socket.prototype.connect = blocked("net.Socket.prototype.connect");
dns.lookup = blocked("dns.lookup");
dnsPromises.lookup = blocked("dns.promises.lookup");
// ESM named imports (`import { lookup } from "node:dns"`) see the patched functions only after this.
syncBuiltinESMExports();
