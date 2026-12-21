import { BlockList, isIPv6 } from "node:net";

const privateNetworks = new BlockList();
privateNetworks.addSubnet("127.0.0.0", 8);
privateNetworks.addSubnet("10.0.0.0", 8);
privateNetworks.addSubnet("172.16.0.0", 12);
privateNetworks.addSubnet("192.168.0.0", 16);
privateNetworks.addSubnet("169.254.0.0", 16);
privateNetworks.addAddress("::1", "ipv6");
privateNetworks.addSubnet("fc00::", 7, "ipv6");
privateNetworks.addSubnet("fe80::", 10, "ipv6");

function isPrivate(address: string): boolean {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, "");
  return privateNetworks.check(plain, isIPv6(plain) ? "ipv6" : "ipv4");
}

/**
 * Which forwarding proxies to believe, from TRUST_PROXY_HOPS. Fastify 5 takes
 * a plain number but quietly trusts nothing, which would put every visitor
 * behind nginx's one address: one shared login limit, and "http" for all.
 * The nearest proxy also has to be on a private network (nginx in the same
 * Docker network is), so a direct outside connection can't claim to be one.
 */
export function trustProxyHops(hops: number) {
  return (address: string, hop: number): boolean => hop < hops && (hop > 0 || isPrivate(address));
}
