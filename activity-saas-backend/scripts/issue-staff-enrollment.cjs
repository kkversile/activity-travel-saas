// Issue initial authenticator setup codes on the dedicated Voya New database.
const { PrismaClient } = require('@prisma/client');
const { createHash, randomBytes } = require('node:crypto');
const { openSync, writeFileSync, closeSync } = require('node:fs');

const target = new URL(process.env.DATABASE_URL);
if (target.hostname !== '127.0.0.1' || target.port !== '55437' || !['/voya_new', '/voya_new_local'].includes(target.pathname)) {
  throw new Error('Use the dedicated Voya New database.');
}
const [output, ...emails] = process.argv.slice(2);
if (!output || !emails.length) throw new Error('Pass a new private output file and the staff email addresses.');
const prisma = new PrismaClient();

async function issue() {
  const accounts = await prisma.user.findMany({ where: { email: { in: [...new Set(emails.map(email => email.toLowerCase()))] }, active: true, role: { in: ['ADMIN','SUPER_ADMIN'] } },
    select: { id: true, email: true } });
  if (accounts.length !== new Set(emails.map(email => email.toLowerCase())).size) throw new Error('One or more addresses do not match active staff accounts.');
  const file = openSync(output, 'wx', 0o600);
  try {
    await prisma.$transaction(async tx => {
      const expiresAt = new Date(Date.now() + 7 * 86400_000);
      const results = [];
      for (const account of accounts.sort((a,b) => a.id.localeCompare(b.id))) {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${account.id} FOR UPDATE`;
        if (await tx.staffAuthenticator.findUnique({ where: { userId: account.id } })) throw new Error('An account is already enrolled. Its authenticator was left in place.');
        const code = randomBytes(24).toString('base64url');
        const tokenHash = createHash('sha256').update(code).digest('hex');
        await tx.staffEnrollmentTicket.upsert({ where: { userId: account.id }, create: { userId: account.id, tokenHash, expiresAt },
          update: { tokenHash, expiresAt } });
        results.push({ email: account.email, setupCode: code, expiresAt });
      }
      writeFileSync(file, JSON.stringify(results, null, 2), 'utf8');
    });
    console.log('Created private, one-time staff setup codes.');
  } finally { closeSync(file); }
}

issue().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => prisma.$disconnect());
