// Run after npm run build against a disposable local DB with the portal session migration.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Test } = require('@nestjs/testing');
const { ConfigModule } = require('@nestjs/config');
const { ValidationPipe } = require('@nestjs/common');
const request = require('supertest');
const { hash } = require('bcryptjs');
const { AuthModule } = require('../dist/auth/auth.module');
const { PrismaService } = require('../dist/prisma/prisma.service');
const { AuditModule } = require('../dist/audit/audit.module');
const { newStaffAuthenticator, staffTotp } = require('../dist/auth/staff-totp');
const { encryptSecret } = require('../dist/common/secret-crypto');
const { ApprovedProfileController } = require('../dist/vendor/approved-profile.controller');
const { ApprovedProfileService } = require('../dist/vendor/approved-profile.service');
const db = new URL(process.env.DATABASE_URL);
assert(process.env.NODE_ENV === 'test' && db.hostname === '127.0.0.1' && db.pathname === '/portalcheck');
const origin = 'http://localhost:3007';
const password = randomUUID();
const sessionHeaders = { Origin: origin, 'X-Voya-Session': 'remember' };
const cookie = res => res.headers['set-cookie'][0].split(';')[0];
const auth = result => ({ Authorization: 'Bearer ' + result.body.accessToken });

async function test() {
  const module = await Test.createTestingModule({
    imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), AuditModule, AuthModule],
    controllers: [ApprovedProfileController],
    providers: [{ provide: ApprovedProfileService, useValue: {save: () => ({saved:true})} }],
  }).compile();
  const app = module.createNestApplication();
  app.useGlobalPipes(new ValidationPipe({whitelist:true, forbidNonWhitelisted:true, transform:true}));
  await app.init();
  const api = request(app.getHttpServer());
  const prisma = app.get(PrismaService);
  const create = role => prisma.user.create({data:{role, fullName:'Session test', email:randomUUID()+'@example.test',
    passwordHash, organizationRole:role==='ADMIN'?null:'OWNER'}});
  const passwordHash = await hash(password, 10);
  const login = (user,mode='remember') => api.post('/auth/login').set({...sessionHeaders,'X-Voya-Session':mode})
    .send({email:user.email,password}).expect(201);
  const post = (res,route='refresh') => api.post('/auth/'+route).set({...sessionHeaders,
    'X-Voya-Session-Id':res.body.sessionId, Cookie:cookie(res)});
  const who = res => api.get('/auth/me').set(auth(res));
  const stamp = (res,data) => prisma.portalSession.update({where:{id:res.body.sessionId},data});
  try {
    const vendor = await create('VENDOR');
    const first = await login(vendor);
    assert.match(first.headers['set-cookie'][0],/HttpOnly.*SameSite=Strict/);
    assert.match(first.headers['set-cookie'][0],/Expires=/);
    const claims = JSON.parse(Buffer.from(first.body.accessToken.split('.')[1],'base64url'));
    assert.equal(claims.exp-claims.iat,900);
    const session = await prisma.portalSession.findUniqueOrThrow({where:{id:first.body.sessionId}});
    assert.equal(+session.expiresAt - +session.lastUsedAt,90*86400000);
    assert.equal(+session.absoluteExpiry - +session.lastUsedAt,365*86400000);
    assert(!cookie(first).includes(session.refreshHash));
    await who(first).expect(200);
    await post(first).set('Origin','https://untrusted.invalid').expect(403);
    await api.post('/auth/refresh').set('Cookie',cookie(first)).expect(403);
    const fresh = await post(first).expect(201);
    assert(cookie(fresh)!==cookie(first));
    const [a,b] = await Promise.all([post(fresh).expect(201),post(fresh).expect(201)]);
    assert(cookie(a)===cookie(b));
    await who(a).expect(200);
    await post(first).expect(401);
    await who(b).expect(401);
    console.log('PASS rotation, concurrent renewal, replay revocation, CSRF, 15m / 90d / 365d policy');
    const current = await login(vendor);
    const temp = await login(vendor,'browser');
    assert(!temp.headers['set-cookie'][0].includes('Expires='));
    const agent = await create('TRAVEL_AGENT');
    const other = await login(agent);
    await who(await post(other).expect(201)).expect(200);
    const list = await api.get('/auth/sessions').set(auth(current)).expect(200);
    assert.equal(list.body.length,2);
    assert.equal(list.body.filter(d=>d.current).length,1);
    assert(!list.text.includes('refreshHash'));
    const revoke = id => api.post('/auth/sessions/'+id+'/revoke').set(auth(current));
    await revoke(current.body.sessionId).expect(403);
    await revoke(other.body.sessionId).expect(201);
    await who(other).expect(200);
    await revoke(temp.body.sessionId).expect(201);
    await who(temp).expect(401);
    const sibling = await login(vendor);
    await revoke('others').expect(201);
    await post(sibling).expect(401);
    await who(current).expect(200);
    console.log('PASS device list, single and all-other revocation, agent isolation and temporary mode');
    const change = () => api.post('/vendor/approved-profile/business').set(auth(current)).send({
      revision:'',legalBusinessName:'Acme',displayName:'Test',city:'Munnar',addressLine:'Test',pinCode:'685612',state:'Kerala',yearEstablished:''});
    await stamp(current,{verifiedAt:new Date(Date.now()-16*60000)});
    await change().expect(403).expect('X-Voya-Auth','verify');
    await api.post('/auth/verify-password').set(auth(current)).send({password}).expect(201);
    await change().expect(201);
    await post(current,'logout').expect(201);
    await post(current).expect(401);
    await who(current).expect(401);
    const stale = await login(vendor);
    await stamp(stale,{expiresAt:new Date(0)});
    await post(stale).expect(401);
    const reset = await login(vendor);
    await prisma.user.update({where:{id:vendor.id},data:{passwordHash:await hash(randomUUID(),10)}});
    await post(reset).expect(401);
    await who(reset).expect(401);
    await prisma.user.update({where:{id:agent.id},data:{active:false}});
    await who(other).expect(401);
    console.log('PASS recent verification, logout, expiry, password reset and disabled account');
    const admin = await create('ADMIN');
    const key = newStaffAuthenticator();
    await prisma.staffAuthenticator.create({data:{userId:admin.id,secret:encryptSecret(key),lastCounter:0}});
    const challenge = await login(admin);
    assert(!challenge.headers['set-cookie']);
    const verified = await api.post('/auth/staff/verify').set(sessionHeaders)
      .send({challengeId:challenge.body.staffChallenge.id, code:staffTotp(key,Math.floor(Date.now()/30000))}).expect(201);
    assert(!verified.headers['set-cookie'][0].includes('Expires='));
    const row = await prisma.portalSession.findUniqueOrThrow({where:{id:verified.body.sessionId}});
    assert.equal(+row.absoluteExpiry - +row.lastUsedAt,8*3600000);
    const renewed = await post(verified).expect(201);
    await who(renewed).expect(200);
    await prisma.staffAuthenticator.update({where:{userId:admin.id},data:{enabledAt:new Date(0)}});
    await post(renewed).expect(401);
    await who(renewed).expect(401);
    console.log('PASS staff authenticator challenge, 8h cap and factor revocation');
  } finally { await app.close(); }
}
test().catch(e=>{ console.error(e.message, e.stack.split('\n').slice(1,4)); process.exitCode=1; });
