import crypto from "node:crypto";
import type {
  BidderRole,
  RoomReaction,
  RoomSeatInfo,
  RoomSnapshot,
} from "../types.js";

const STALE_SEAT_MS = 180_000; // 3 minutes idle before a non-leading seat can be reclaimed
const REACTION_TTL_MS = 12_000;
const ALLOWED_EMOJIS = new Set(["🔥", "⚡", "👀", "🎉", "💎", "👏"]);

export interface ParticipantSession {
  sessionId: string;
  nickname: string;
  seat: BidderRole | "spectator";
  joinedAtMs: number;
  lastSeenMs: number;
}

const DEFAULT_SEAT_LABELS: Record<BidderRole, string> = {
  bidder_a: "Seat 1 (Node A)",
  bidder_b: "Seat 2 (Node B)",
  bidder_c: "Seat 3 (Node C)",
};

export class RoomManager {
  readonly code: string;
  title: string;
  hostHandle: string;
  activeLotId: string;
  autoAdvanceEnabled = true;
  nextAdvanceAt: number | null = null;

  private readonly bidderRoles: BidderRole[];
  private readonly sessions = new Map<string, ParticipantSession>();
  private readonly reactions: RoomReaction[] = [];
  private sseConnectionCount = 0;

  constructor(opts: {
    bidderRoles: BidderRole[];
    initialLotId: string;
    code?: string;
    title?: string;
    hostHandle?: string;
  }) {
    this.bidderRoles = opts.bidderRoles;
    this.activeLotId = opts.initialLotId;
    this.code = opts.code ?? "7K2P";
    this.title = opts.title ?? "Friday Night Collectibles";
    this.hostHandle = opts.hostHandle ?? "@karta.jakarta";
  }

  setSseConnectionCount(count: number): void {
    this.sseConnectionCount = Math.max(0, count);
  }

  private sanitizeNickname(raw?: string): string {
    const cleaned = (raw ?? "")
      .replace(/[^\w\s@.-]/g, "")
      .trim()
      .slice(0, 24);
    return cleaned || `Bidder ${Math.floor(100 + Math.random() * 900)}`;
  }

  pruneStale(nowMs = Date.now(), protectedRoles: Set<BidderRole> = new Set()): void {
    for (const [sid, sess] of this.sessions.entries()) {
      if (nowMs - sess.lastSeenMs > STALE_SEAT_MS) {
        if (sess.seat !== "spectator" && protectedRoles.has(sess.seat)) {
          // Keep leading bidder's identity intact until their lot settles
          continue;
        }
        this.sessions.delete(sid);
      }
    }
    while (
      this.reactions.length > 0 &&
      nowMs - this.reactions[this.reactions.length - 1].createdAtMs > REACTION_TTL_MS
    ) {
      this.reactions.pop();
    }
  }

  private findSeatHolder(role: BidderRole): ParticipantSession | undefined {
    for (const s of this.sessions.values()) {
      if (s.seat === role) return s;
    }
    return undefined;
  }

  join(opts: {
    sessionId?: string;
    nickname?: string;
    preferredSeat?: BidderRole | "spectator";
    protectedRoles?: Set<BidderRole>;
    nowMs?: number;
  }): ParticipantSession {
    const nowMs = opts.nowMs ?? Date.now();
    this.pruneStale(nowMs, opts.protectedRoles);

    const existingId = opts.sessionId?.trim();
    if (existingId && this.sessions.has(existingId)) {
      const existing = this.sessions.get(existingId)!;
      if (opts.nickname?.trim()) {
        existing.nickname = this.sanitizeNickname(opts.nickname);
      }
      existing.lastSeenMs = nowMs;
      if (
        opts.preferredSeat &&
        opts.preferredSeat !== existing.seat
      ) {
        this.assignSeatInternal(existing, opts.preferredSeat, false);
      }
      return { ...existing };
    }

    const sessionId = existingId || crypto.randomUUID();
    const nickname = this.sanitizeNickname(opts.nickname);
    let assignedSeat: BidderRole | "spectator" = "spectator";

    if (opts.preferredSeat === "spectator") {
      assignedSeat = "spectator";
    } else if (
      opts.preferredSeat &&
      this.bidderRoles.includes(opts.preferredSeat) &&
      !this.findSeatHolder(opts.preferredSeat)
    ) {
      assignedSeat = opts.preferredSeat;
    } else {
      const firstOpen = this.bidderRoles.find((r) => !this.findSeatHolder(r));
      assignedSeat = firstOpen ?? "spectator";
    }

    const session: ParticipantSession = {
      sessionId,
      nickname,
      seat: assignedSeat,
      joinedAtMs: nowMs,
      lastSeenMs: nowMs,
    };
    this.sessions.set(sessionId, session);
    return { ...session };
  }

  private assignSeatInternal(
    session: ParticipantSession,
    target: BidderRole | "spectator",
    allowTakeover: boolean
  ): void {
    if (target === "spectator") {
      session.seat = "spectator";
      return;
    }
    if (!this.bidderRoles.includes(target)) {
      throw new Error(`Seat ${target} is not configured on this Fiber cluster`);
    }
    const holder = this.findSeatHolder(target);
    if (holder && holder.sessionId !== session.sessionId) {
      if (!allowTakeover) {
        throw new Error(`${DEFAULT_SEAT_LABELS[target]} is currently held by ${holder.nickname}`);
      }
      holder.seat = "spectator";
    }
    session.seat = target;
  }

  switchSeat(opts: {
    sessionId: string;
    seat: BidderRole | "spectator";
    allowTakeover?: boolean;
    nowMs?: number;
  }): ParticipantSession {
    const nowMs = opts.nowMs ?? Date.now();
    const session = this.sessions.get(opts.sessionId);
    if (!session) {
      return this.join({
        sessionId: opts.sessionId,
        preferredSeat: opts.seat,
        nowMs,
      });
    }
    this.assignSeatInternal(session, opts.seat, Boolean(opts.allowTakeover));
    session.lastSeenMs = nowMs;
    return { ...session };
  }

  heartbeat(sessionId: string, nowMs = Date.now()): ParticipantSession | null {
    const sess = this.sessions.get(sessionId);
    if (!sess) return null;
    sess.lastSeenMs = nowMs;
    return { ...sess };
  }

  leave(sessionId: string): boolean {
    return this.sessions.delete(sessionId);
  }

  getSession(sessionId?: string): ParticipantSession | undefined {
    if (!sessionId) return undefined;
    return this.sessions.get(sessionId);
  }

  getNicknameForRole(role: BidderRole, fallbackLabel: string): string {
    const holder = this.findSeatHolder(role);
    return holder ? holder.nickname : fallbackLabel;
  }

  getSessionIdForRole(role: BidderRole): string | undefined {
    return this.findSeatHolder(role)?.sessionId;
  }

  getActiveHumanSeatCount(nowMs = Date.now()): number {
    this.pruneStale(nowMs);
    let count = 0;
    for (const role of this.bidderRoles) {
      if (this.findSeatHolder(role)) count++;
    }
    return count;
  }

  pickUnoccupiedRole(excludeRole?: BidderRole): BidderRole | null {
    for (const role of this.bidderRoles) {
      if (role === excludeRole) continue;
      if (!this.findSeatHolder(role)) return role;
    }
    for (const role of this.bidderRoles) {
      if (role !== excludeRole) return role;
    }
    return null;
  }

  addReaction(opts: {
    sessionId?: string;
    emoji: string;
    nowMs?: number;
  }): RoomReaction {
    const nowMs = opts.nowMs ?? Date.now();
    const emoji = ALLOWED_EMOJIS.has(opts.emoji) ? opts.emoji : "🔥";
    const sess = opts.sessionId ? this.sessions.get(opts.sessionId) : undefined;
    if (sess) sess.lastSeenMs = nowMs;
    const reaction: RoomReaction = {
      id: crypto.randomUUID(),
      emoji,
      sender: sess?.nickname ?? "Spectator",
      createdAtMs: nowMs,
    };
    this.reactions.unshift(reaction);
    if (this.reactions.length > 16) this.reactions.pop();
    return reaction;
  }

  getSnapshot(
    nowMs = Date.now(),
    protectedRoles: Set<BidderRole> = new Set()
  ): RoomSnapshot {
    this.pruneStale(nowMs, protectedRoles);
    const seats: RoomSeatInfo[] = this.bidderRoles.map((role) => {
      const holder = this.findSeatHolder(role);
      return {
        role,
        nodeLabel: DEFAULT_SEAT_LABELS[role],
        occupied: Boolean(holder),
        sessionId: holder?.sessionId,
        nickname: holder?.nickname ?? DEFAULT_SEAT_LABELS[role],
        lastSeenMs: holder?.lastSeenMs,
      };
    });

    let spectatorCount = 0;
    for (const s of this.sessions.values()) {
      if (s.seat === "spectator") spectatorCount++;
    }
    const onlineCount = Math.max(this.sseConnectionCount, this.sessions.size, 1);

    return {
      code: this.code,
      title: this.title,
      hostHandle: this.hostHandle,
      onlineCount,
      spectatorCount,
      activeLotId: this.activeLotId,
      autoAdvanceEnabled: this.autoAdvanceEnabled,
      nextAdvanceAt: this.nextAdvanceAt,
      seats,
      recentReactions: this.reactions.filter((r) => nowMs - r.createdAtMs <= REACTION_TTL_MS),
    };
  }
}
