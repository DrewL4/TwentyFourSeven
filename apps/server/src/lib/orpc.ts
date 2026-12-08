import { ORPCError, os } from "@orpc/server";
import type { Context } from "./context";
import {
  ADMIN_REQUIRED_MESSAGE,
  MANAGER_REQUIRED_MESSAGE,
  getEffectiveRole,
  isManagerOrAdmin,
} from "./admin-auth";
import { isActiveUser } from "./user-access";
import { auditProcedureCall } from "./orpc-audit";
import { roleRank, type TfsRole } from "./wt-roles";

export const o = os.$context<Context>();

export const publicProcedure = o;

const requireAuth = o.middleware(async ({ context, next }) => {
  const userId = context.session?.user?.id;
  // Deactivated users are signed out: an old session cookie is not enough.
  if (!userId || !(await isActiveUser(userId, context.db))) {
    throw new ORPCError("UNAUTHORIZED");
  }
  return next({
    context: {
      session: context.session,
    },
  });
});

export const protectedProcedure = publicProcedure.use(requireAuth);

/**
 * Roles come from WatchTower (owner/admin = ADMIN, manager = MANAGER, everyone else USER).
 * The role is read on every call and re-checked with WatchTower every 5 minutes, failing
 * closed, so a demotion applies without a new session.
 *
 * A Manager or Admin call that changes something, and any refused attempt by a signed-in
 * user, goes to the audit outbox.
 */
function requireRole(needed: TfsRole, message: string) {
  return o.middleware(async ({ context, next, path }, input) => {
    const userId = context.session?.user?.id;
    if (!userId || !(await isActiveUser(userId, context.db))) {
      throw new ORPCError("UNAUTHORIZED");
    }
    const role = await getEffectiveRole(userId, context.db);
    const call = { userId, role, db: context.db, path, input, ip: context.ip, userAgent: context.userAgent };
    if (roleRank(role) < roleRank(needed)) {
      await auditProcedureCall({ ...call, result: "denied" });
      throw new ORPCError("FORBIDDEN", { message });
    }
    const output = await next({
      context: {
        session: context.session,
      },
    });
    await auditProcedureCall({ ...call, result: "ok" });
    return output;
  });
}

/** Admin only: users, viewers, settings, sources, integrations. */
export const adminProcedure = publicProcedure.use(requireRole("ADMIN", ADMIN_REQUIRED_MESSAGE));

/** Manager or Admin: channels, franchises, programming (EPG) and the library page. */
export const managerProcedure = publicProcedure.use(requireRole("MANAGER", MANAGER_REQUIRED_MESSAGE));

/**
 * Stealth channels are hidden from viewers (the M3U, guide and HDHomeRun lineup never list
 * them). Managers and Admins create and edit channels, so they see them in the app.
 */
export async function seesStealthChannels(context: Pick<Context, "session" | "db">): Promise<boolean> {
  const userId = context.session?.user?.id;
  return !!userId && (await isManagerOrAdmin(userId, context.db));
}

/** Viewers get NOT_FOUND for a stealth channel, the same answer as for a channel that doesn't exist. */
export async function assertChannelVisible(
  context: Pick<Context, "session" | "db">,
  channelNumber: number,
): Promise<void> {
  if (await seesStealthChannels(context)) return;
  const channel = await context.db.channel.findUnique({ where: { number: channelNumber }, select: { stealth: true } });
  if (!channel || channel.stealth) throw new ORPCError("NOT_FOUND", { message: "Channel not found" });
}
