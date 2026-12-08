import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ORPCError, call } from '@orpc/server';

// Reads that used to answer anyone: now sign-in (or Manager/Admin), and viewers never see stealth channels.
const dir = mkdtempSync(path.join(tmpdir(), 'tfs-reads-'));
process.env.DATABASE_URL = `file:${path.join(dir, 't.db')}`;
let prisma: typeof import('./prisma').prisma;
let routers: typeof import('../routers/index');

const anon = () => ({ session: null as any, db: prisma });
const ctx = (id: string) => ({ session: { user: { id } } as any, db: prisma, ip: '10.0.0.5', userAgent: 'test' });
const code = (c: string) => (e: unknown) => e instanceof ORPCError && e.code === c;

before(async () => {
  execFileSync('npx', ['prisma', 'db', 'push', '--schema', './prisma/schema', '--skip-generate'], {
    cwd: path.resolve(__dirname, '../..'),
    env: process.env,
    stdio: 'ignore',
  });
  ({ prisma } = await import('./prisma'));
  routers = await import('../routers/index');
  for (const [id, role] of [['adm', 'ADMIN'], ['mgr', 'MANAGER'], ['usr', 'USER']]) {
    await prisma.user.create({
      data: { id, name: id, email: `${id}@example.test`, emailVerified: true, role, isActive: true, createdAt: new Date(), updatedAt: new Date() } as any,
    });
  }
  await prisma.settings.create({
    data: { id: 'singleton', watchTowerUrl: 'http://wt.internal:3000', localMediaPaths: '/movies,/tv', espgUrl: 'http://espg.internal', tmdbApiKey: 'tmdb-placeholder', guideDays: 5 },
  });
  const now = Date.now();
  for (const [number, stealth] of [[1, false], [2, true]] as const) {
    const ch = await prisma.channel.create({ data: { number, name: `Ch ${number}`, stealth, catchupEnabled: true } as any });
    await prisma.program.create({ data: { channelId: ch.id, startTime: new Date(now - 60_000), duration: 3_600_000 } as any });
  }
});

after(async () => {
  await prisma?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

const r = () => routers.appRouter;

describe('signed-out callers get 401 on the reads that used to be public', () => {
  it('channels, guide, settings, catchup, library, programming', async () => {
    const calls: [any, any][] = [
      [r().channels.list, undefined],
      [r().channels.listSummary, undefined],
      [r().channels.get, { id: 'x' }],
      [r().channels.getLineup, { id: 'x' }],
      [r().channels.getShowEpisodes, { channelId: 'x', showId: 'y' }],
      [r().guide.current, undefined],
      [r().guide.channel, { channelId: 'x' }],
      [r().settings.get, undefined],
      [r().settings.viewer, undefined],
      [r().catchup.isAvailable, { channelNumber: 1 }],
      [r().catchup.getPrograms, { channelNumber: 1 }],
      [r().catchup.getStreamInfo, { channelNumber: 1, time: new Date().toISOString() }],
      [r().library.stats, {}],
      [r().library.shows, {}],
      [r().library.movies, {}],
      [r().programming.status, undefined],
    ];
    for (const [proc, input] of calls) {
      await assert.rejects(call(proc, input, { context: anon() }), code('UNAUTHORIZED'));
    }
  });
  it('the health check stays open', async () => {
    assert.equal(await call(r().healthCheck, undefined, { context: anon() }), 'OK');
  });
});

describe('viewers', () => {
  it('never see stealth channels in the channel list or the guide', async () => {
    const list = await call(r().channels.listSummary, undefined, { context: ctx('usr') });
    assert.deepEqual(list.map((c: any) => c.number), [1]);
    const full = await call(r().channels.list, undefined, { context: ctx('usr') });
    assert.deepEqual(full.map((c: any) => c.number), [1]);
    const guide = await call(r().guide.current, undefined, { context: ctx('usr') });
    assert.deepEqual(guide.map((p: any) => p.channel.number), [1]);
    const stealthId = (await prisma.channel.findUnique({ where: { number: 2 } }))!.id;
    assert.equal((await call(r().guide.channel, { channelId: stealthId }, { context: ctx('usr') })).length, 0);
  });
  it('get NOT_FOUND for catch-up on a stealth channel', async () => {
    await assert.rejects(call(r().catchup.isAvailable, { channelNumber: 2 }, { context: ctx('usr') }), code('NOT_FOUND'));
    assert.ok(await call(r().catchup.isAvailable, { channelNumber: 1 }, { context: ctx('usr') }));
  });
  it('settings.viewer gives only what Home and the Guide need', async () => {
    const s = await call(r().settings.viewer, undefined, { context: ctx('usr') });
    assert.deepEqual(Object.keys(s).sort(), ['catchupEnabled', 'guideDays', 'hdhrActive']);
    assert.equal(s.guideDays, 5);
  });
  it('are refused the admin settings and the Manager pages', async () => {
    await assert.rejects(call(r().settings.get, undefined, { context: ctx('usr') }), code('FORBIDDEN'));
    await assert.rejects(call(r().settings.get, undefined, { context: ctx('mgr') }), code('FORBIDDEN'));
    await assert.rejects(call(r().library.stats, {}, { context: ctx('usr') }), code('FORBIDDEN'));
    await assert.rejects(call(r().channels.getLineup, { id: 'x' }, { context: ctx('usr') }), code('FORBIDDEN'));
    await assert.rejects(call(r().programming.status, undefined, { context: ctx('usr') }), code('FORBIDDEN'));
  });
});

describe('staff', () => {
  it('Managers and Admins see stealth channels (they edit them)', async () => {
    for (const who of ['mgr', 'adm']) {
      const list = await call(r().channels.listSummary, undefined, { context: ctx(who) });
      assert.deepEqual(list.map((c: any) => c.number), [1, 2]);
      const guide = await call(r().guide.current, undefined, { context: ctx(who) });
      assert.deepEqual(guide.map((p: any) => p.channel.number), [1, 2]);
    }
  });
  it('Admins get the full settings', async () => {
    const s = await call(r().settings.get, undefined, { context: ctx('adm') });
    assert.equal(s.watchTowerUrl, 'http://wt.internal:3000');
    assert.equal(s.tmdbKeyConfigured, true);
  });
  it('library debug is admin-only', async () => {
    await assert.rejects(call(r().library.debug, undefined, { context: ctx('mgr') }), code('FORBIDDEN'));
  });
});

describe('legacy stream procedures', () => {
  it('the broken /stream/channel links are gone; validate stays (admin)', () => {
    assert.deepEqual(Object.keys(r().stream), ['validate']);
  });
});
