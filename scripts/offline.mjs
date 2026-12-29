// Offline socket guard: blocks any non-localhost TCP connection when preloaded
// via `NODE_OPTIONS=--import ./scripts/offline.mjs`.
import net from 'node:net';

const LOCAL_HOST =
  /^(?:localhost|(?:.+\.)?localhost|127(?:\.\d{1,3}){3}|::1|::|0\.0\.0\.0|::ffff:127(?:\.\d{1,3}){3})$/i;
const originalConnect = net.Socket.prototype.connect;

function extractHost(args) {
  const [first, second] = Array.isArray(args[0]) ? args[0] : args;

  if (first !== null && typeof first === 'object') {
    return first.path ? undefined : (first.host ?? 'localhost');
  }
  if (typeof first === 'string' && !/^\d+$/.test(first)) {
    return undefined;
  }
  return typeof second === 'string' ? second : 'localhost';
}

net.Socket.prototype.connect = function (...args) {
  const host = extractHost(args);
  if (host === undefined || LOCAL_HOST.test(host.replace(/^\[|\]$/g, ''))) {
    return originalConnect.apply(this, args);
  }

  throw new Error(
    `Offline guard blocked outbound TCP connection to "${host}". Only localhost and Unix sockets are allowed.`,
  );
};
