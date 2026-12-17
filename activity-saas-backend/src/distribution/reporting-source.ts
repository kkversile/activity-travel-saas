import { Prisma } from '@prisma/client';

const sources = [
  { key: 'VOYA_WEB', type: 'DIRECT', name: 'Website & app', aliases: ['DIRECT - VOYA', 'VOYA_WEBSITE', 'VOYA_APP'] },
  { key: 'VOYA_AGENT', type: 'INTERNAL_MARKETPLACE', name: 'Agent portal', aliases: [] },
  { key: 'MMT', type: 'OTA', name: 'MakeMyTrip', aliases: ['MAKEMYTRIP', 'MAKE_MY_TRIP'] },
] as const;
const byCode = new Map<string, Pick<(typeof sources)[number], 'key' | 'type' | 'name'>>(
  sources.flatMap(({ key, type, name, aliases }) => [key, ...aliases].map(code => [code, { key, type, name }] as const)),
);

// Older bookings stored channel labels or short codes that predate the channel directory.
export function reportingSource(code: string) {
  return byCode.get(code.trim().toUpperCase());
}

export function reportingChannelSql(code: Prisma.Sql) {
  const trimmed = Prisma.sql`regexp_replace(${code}, '^[[:space:]]+|[[:space:]]+$', '', 'g')`;
  const recognized = sources.map(({ key, aliases }) =>
    Prisma.sql`WHEN upper(${trimmed}) IN (${Prisma.join([key, ...aliases])}) THEN ${key}`);
  return Prisma.sql`CASE ${Prisma.join(recognized, ' ')} ELSE ${trimmed} END`;
}
