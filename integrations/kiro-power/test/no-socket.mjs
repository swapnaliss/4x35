// P-PWR-1 preload, given through NODE_OPTIONS so the server starts with the exact command and args
// of the power's mcp.json. Any attempt to open a socket (TCP or IPC connect, a listening server, UDP)
// or to resolve a host name throws, so a tool call that reached for the network fails. It covers more
// than apps/mcp/test/no-network.mjs (P-MCP-3), which blocks outgoing connections and DNS only.
import dgram from "node:dgram";
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

const blocked = (what) => () => {
  throw new Error(`P-PWR-1: socket attempted (${what})`);
};

net.connect = blocked("net.connect");
net.createConnection = blocked("net.createConnection");
net.createServer = blocked("net.createServer");
net.Socket.prototype.connect = blocked("net.Socket.prototype.connect");
net.Server.prototype.listen = blocked("net.Server.prototype.listen");
dgram.createSocket = blocked("dgram.createSocket");
dns.lookup = blocked("dns.lookup");
dns.resolve = blocked("dns.resolve");
dnsPromises.lookup = blocked("dns.promises.lookup");
dnsPromises.resolve = blocked("dns.promises.resolve");
// ESM named imports (`import { connect } from "node:net"`) see the patched functions only after this.
syncBuiltinESMExports();
