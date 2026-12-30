// Where the live server may open a mail connection. A mailbox "server" typed into the settings
// or a connection test must be a public mail server on a mail port, so those forms cannot be
// used to probe the server's own network or its cloud metadata address.
// Development machines are not restricted (they use local test mail servers).
// MAIL_HOST_ALLOWLIST (comma separated) narrows the live server to those hosts only.
import { lookup as dnsLookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { isLiveRuntime } from "./runtimeEnvironment.js";

const PORTS = { imap: new Set([143, 993]), smtp: new Set([25, 465, 587, 2525]) };

const privateRanges = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
]) privateRanges.addSubnet(address, prefix, "ipv4");
for (const [address, prefix] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]]) {
  privateRanges.addSubnet(address, prefix, "ipv6");
}

export const isPrivateAddress = (address) => {
  const family = isIP(address);
  return family === 0 || privateRanges.check(address, family === 6 ? "ipv6" : "ipv4");
};

const refused = (message) => Object.assign(new Error(message), { code: "MAIL_HOST_NOT_ALLOWED" });

export const assertMailTargetAllowed = async ({ host, port, kind }, { env = process.env, lookup = dnsLookup } = {}) => {
  if (!isLiveRuntime(env)) return;
  const label = kind.toUpperCase();
  const name = String(host || "").trim().toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  if (!PORTS[kind].has(Number(port))) {
    throw refused(`${label} port ${Number(port) || "?"} is not allowed. Use ${[...PORTS[kind]].join(", ")}.`);
  }
  const allowList = String(env.MAIL_HOST_ALLOWLIST || "").split(",").map((entry) => entry.trim().toLowerCase()).filter(Boolean);
  if (allowList.length && !allowList.includes(name)) throw refused(`${label} server ${name} is not on this system's list of allowed mail servers.`);
  const notPublic = refused(`${label} server must be a public mail server name.`);
  if (!name || (!isIP(name) && (!name.includes(".") || /\.(local|localhost|internal)$/.test(name)))) throw notPublic;
  let addresses;
  try {
    addresses = isIP(name) ? [{ address: name }] : await lookup(name, { all: true });
  } catch {
    throw refused(`${label} server ${name} could not be found.`);
  }
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) throw notPublic;
};
