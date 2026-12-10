import { ORPCError } from "@orpc/server";
import type { PrismaClient } from "../../prisma/generated/client";

export type ChannelNumberChange = { id: string; from: number; to: number };

/**
 * New numbers for a channel order: the channels keep the SAME set of numbers (gaps stay, so
 * 100/101/205 stays 100/101/205), handed out in the new order. Returns only real changes.
 * `orderedIds` must be a permutation of all channel ids (no missing, extra or repeated ids).
 */
export function planChannelRenumber(
  channels: readonly { id: string; number: number }[],
  orderedIds: readonly string[],
): ChannelNumberChange[] {
  const byId = new Map(channels.map((c) => [c.id, c]));
  if (orderedIds.length !== channels.length || new Set(orderedIds).size !== orderedIds.length) {
    throw new ORPCError("BAD_REQUEST", { message: "The new order must list every channel exactly once." });
  }
  for (const id of orderedIds) {
    if (!byId.has(id)) throw new ORPCError("BAD_REQUEST", { message: "The new order lists a channel that does not exist." });
  }
  const numbers = channels.map((c) => c.number).sort((a, b) => a - b);
  const changes: ChannelNumberChange[] = [];
  orderedIds.forEach((id, i) => {
    const c = byId.get(id)!;
    if (c.number !== numbers[i]) changes.push({ id, from: c.number, to: numbers[i] });
  });
  return changes;
}

type Db = Pick<PrismaClient, "channel" | "$transaction">;

/**
 * Writes a whole channel order in ONE transaction. Channel.number is unique, so moved channels
 * first park on temporary negative numbers and then take their final ones; a failure rolls
 * everything back (no half-renumbered lineup).
 */
export async function reorderChannels(db: Db, orderedIds: readonly string[]) {
  return db.$transaction(async (tx) => {
    const channels = await tx.channel.findMany({ select: { id: true, number: true } });
    const changes = planChannelRenumber(channels, orderedIds);
    for (let i = 0; i < changes.length; i++) {
      await tx.channel.update({ where: { id: changes[i].id }, data: { number: -(i + 1) } });
    }
    for (const c of changes) {
      await tx.channel.update({ where: { id: c.id }, data: { number: c.to } });
    }
    return { updated: changes.length, changes };
  });
}
