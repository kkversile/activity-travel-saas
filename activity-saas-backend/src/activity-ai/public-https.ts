import { lookup } from 'node:dns/promises';
import { BlockList } from 'node:net';
import { Agent } from 'undici';

const nonPublicIpv4 = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) nonPublicIpv4.addSubnet(address, bits);

export async function publicDispatcher(url: URL) {
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  if (!addresses.length || addresses.some(({ address }) => nonPublicIpv4.check(address))) return null;

  // Connect to the checked address while retaining the publisher hostname for TLS.
  return new Agent({ connect: {
    family: 4,
    lookup: (_hostname, _options, callback) => callback(null, addresses[0].address, 4),
  } });
}
