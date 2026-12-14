import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { getUser, isOrgMember, requireSuperAdmin } from "./lib/auth";

export const upsert = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not authenticated");
    const existing = await ctx.db
      .query("users")
      .withIndex("by_clerk_user_id", (q) => q.eq("clerkUserId", identity.tokenIdentifier))
      .unique();

    const name = identity.name?.trim() || identity.nickname?.trim() || identity.email || "Unknown";

    if (existing) {
      await ctx.db.patch(existing._id, {
        name,
        email: identity.email ?? existing.email,
      });
      return existing._id;
    }

    return ctx.db.insert("users", {
      clerkUserId: identity.tokenIdentifier,
      name,
      email: identity.email ?? "",
    });
  },
});

export const me = query({
  args: {},
  handler: async (ctx) => {
    return getUser(ctx);
  },
});

export const list = query({
  // Members pass their organisation to search for an account to link.
  args: { organizationId: v.optional(v.id("organizations")) },
  handler: async (ctx, args) => {
    const viewer = await getUser(ctx);
    const isSuperAdmin = viewer?.isSuperAdmin ?? false;
    const isMember = args.organizationId ? await isOrgMember(ctx, args.organizationId) : false;
    if (!isSuperAdmin && !isMember) return [];
    const users = await ctx.db.query("users").take(200);
    return users.map((user) => ({
      _id: user._id,
      _creationTime: user._creationTime,
      name: user.name,
      email: user.email,
      isSuperAdmin: isSuperAdmin ? user.isSuperAdmin : undefined,
    }));
  },
});

export const setSuperAdmin = mutation({
  args: {
    userId: v.id("users"),
    isSuperAdmin: v.boolean(),
  },
  handler: async (ctx, args) => {
    await requireSuperAdmin(ctx);
    await ctx.db.patch(args.userId, { isSuperAdmin: args.isSuperAdmin });
  },
});
