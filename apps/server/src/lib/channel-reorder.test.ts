import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ORPCError, call } from '@orpc/server';
import { planChannelRenumber } from './channel-reorder';

// channels.reorder: Managers drag channels in the Channels rail; the whole order is written in one
// transaction and the channels keep the same set of numbers.
const dir = mkdtempSync(path.join(tmpdir(), 'tfs-reorder-'));
process.env.DATABASE_URL = `file:${path.join(dir, 't.db')}`;
process.env.BETTER_AUTH_SECRET = 'test-secret-for-channel-reorder';
let prisma: typeof import('./prisma').prisma;
let routers: typeof import('../routers/index');

before(async () => {
  execFileSync('npx', ['prisma', 'db', 'push', '--schema', './prisma/schema', '--skip-generate'], {
    cwd: path.resolve(__dirname, '../..'),
    env: process.env,
    stdio: 'ignore',
  });
  ({ prisma } = await import('./prisma'));
  routers = await import('../routers/index');
});
after(async () => {
  await prisma?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

async function seed(id: string, role: string) {
  await prisma.user.upsert({
    where: { id },
    update: { role, isActive: true },
    create: { id, name: `User ${id}`, email: `${id}@example.test`, emailVerified: true, role, isActive: true, createdAt: new Date(), updatedAt: new Date() } as any,
  });
}
const ctx = (id: string) => ({ session: { user: { id } } as any, db: prisma, ip: '10.0.0.5', userAgent: 'test' });
const reorder = () => (routers as any).appRouter.channels.reorder;
const numbers = async () =>
  Object.fromEntries((await prisma.channel.findMany({ orderBy: { number: 'asc' } })).map((c) => [c.name, c.number]));

beforeEach(async () => {
  await seed('mgr', 'MANAGER');
  await seed('ann', 'USER');
  await prisma.channel.deleteMany();
  for (const [name, number] of [['A', 100], ['B', 101], ['C', 205]] as const) {
    await prisma.channel.create({ data: { name, number } });
  }
});

const idsOf = async (...names: string[]) => {
  const all = await prisma.channel.findMany();
  return names.map((n) => all.find((c) => c.name === n)!.id);
};

describe('planChannelRenumber', () => {
  const chans = [{ id: 'a', number: 1 }, { id: 'b', number: 5 }, { id: 'c', number: 9 }];
  it('hands the same numbers out in the new order', () => {
    assert.deepEqual(planChannelRenumber(chans, ['b', 'c', 'a']), [
      { id: 'b', from: 5, to: 1 },
      { id: 'c', from: 9, to: 5 },
      { id: 'a', from: 1, to: 9 },
    ]);
    assert.deepEqual(planChannelRenumber(chans, ['a', 'b', 'c']), []);
  });
  it('rejects missing, repeated or unknown ids', () => {
    const bad = (e: unknown) => e instanceof ORPCError && e.code === 'BAD_REQUEST';
    assert.throws(() => planChannelRenumber(chans, ['a', 'b']), bad);
    assert.throws(() => planChannelRenumber(chans, ['a', 'a', 'b']), bad);
    assert.throws(() => planChannelRenumber(chans, ['a', 'b', 'zz']), bad);
  });
});

describe('channels.reorder', () => {
  it('renumbers in one go and keeps the number set (gaps stay)', async () => {
    const out: any = await call(reorder(), { orderedIds: await idsOf('C', 'A', 'B') }, { context: ctx('mgr') });
    assert.equal(out.updated, 3);
    assert.deepEqual(await numbers(), { C: 100, A: 101, B: 205 });
  });
  it('a swap of two neighbours only touches those two', async () => {
    const out: any = await call(reorder(), { orderedIds: await idsOf('B', 'A', 'C') }, { context: ctx('mgr') });
    assert.equal(out.updated, 2);
    assert.deepEqual(await numbers(), { B: 100, A: 101, C: 205 });
  });
  it('is idempotent', async () => {
    const order = await idsOf('C', 'B', 'A');
    await call(reorder(), { orderedIds: order }, { context: ctx('mgr') });
    const again: any = await call(reorder(), { orderedIds: order }, { context: ctx('mgr') });
    assert.equal(again.updated, 0);
    assert.deepEqual(await numbers(), { C: 100, B: 101, A: 205 });
  });
  it('leaves everything untouched when the order is incomplete', async () => {
    await assert.rejects(
      call(reorder(), { orderedIds: await idsOf('C', 'A') }, { context: ctx('mgr') }),
      (e: unknown) => e instanceof ORPCError && e.code === 'BAD_REQUEST',
    );
    assert.deepEqual(await numbers(), { A: 100, B: 101, C: 205 });
  });
  it('is Manager-only', async () => {
    await assert.rejects(
      call(reorder(), { orderedIds: await idsOf('C', 'A', 'B') }, { context: ctx('ann') }),
      (e: unknown) => e instanceof ORPCError && e.code === 'FORBIDDEN',
    );
    await assert.rejects(
      call(reorder(), { orderedIds: await idsOf('C', 'A', 'B') }, { context: { db: prisma } as any }),
      (e: unknown) => e instanceof ORPCError && e.code === 'UNAUTHORIZED',
    );
    assert.deepEqual(await numbers(), { A: 100, B: 101, C: 205 });
  });
});
