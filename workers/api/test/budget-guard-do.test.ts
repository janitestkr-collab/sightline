import { env } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BudgetGuardDO } from "../src/budget-guard-do.js";

function getGuardStub(name: string) {
  const id = env.BUDGET_GUARD.idFromName(name);
  return env.BUDGET_GUARD.get(id);
}

describe("BudgetGuardDO (SQLite WAL tables, $80 reserve, rolling caps, T+125s alarm)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("initializes all 4 required SQLite tables on startup", async () => {
    const stub = getGuardStub("schema-check");
    const tables = await runInDurableObject(stub, async (_instance: BudgetGuardDO, state) => {
      const rows = state.storage.sql
        .exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .toArray();
      return rows.map((r) => r.name);
    });

    expect(tables).toContain("active_leases");
    expect(tables).toContain("daily_spend");
    expect(tables).toContain("ip_daily_spend");
    expect(tables).toContain("usage_cache");
  });

  it("enforces <=1 live lease per IP and <=2 live leases globally, then frees slot on hangup", async () => {
    const stub = getGuardStub("concurrency-lock");
    const now = Date.parse("2026-12-26T12:00:00Z");

    const leaseA1 = await stub.acquireRealtimeLease({ ipHash: "ip_a", nowMs: now });
    expect(leaseA1.ok).toBe(true);
    if (!leaseA1.ok) throw new Error("expected leaseA1");

    // Same IP cannot hold 2 concurrent sessions
    const leaseA2 = await stub.acquireRealtimeLease({ ipHash: "ip_a", nowMs: now + 1000 });
    expect(leaseA2.ok).toBe(false);
    if (!leaseA2.ok) {
      expect(leaseA2.reason).toBe("ip_concurrency_limit");
    }

    // Second distinct IP takes slot 2
    const leaseB1 = await stub.acquireRealtimeLease({ ipHash: "ip_b", nowMs: now + 2000 });
    expect(leaseB1.ok).toBe(true);

    // Third distinct IP blocked at global 2-session ceiling
    const leaseC1 = await stub.acquireRealtimeLease({ ipHash: "ip_c", nowMs: now + 3000 });
    expect(leaseC1.ok).toBe(false);
    if (!leaseC1.ok) {
      expect(leaseC1.reason).toBe("global_concurrency_limit");
      expect(leaseC1.activeSessions).toBe(2);
      expect(leaseC1.maxSessions).toBe(2);
    }

    // Releasing leaseA1 frees a slot cleanly and records usage
    const released = await stub.releaseRealtimeLease({
      leaseId: leaseA1.leaseId,
      inputSeconds: 30,
      slgSeconds: 15,
      nowMs: now + 35_000,
    });
    expect(released.ended).toBe(true);
    // 30s glance (0.5 cr) + 15s slg.3 (0.6 cr) = 1.1 cr
    expect(released.creditsRecorded).toBeCloseTo(1.1, 3);

    // Third IP can now acquire immediately
    const leaseC2 = await stub.acquireRealtimeLease({ ipHash: "ip_c", nowMs: now + 36_000 });
    expect(leaseC2.ok).toBe(true);
  });

  it("protects the $80 (320-credit) judging reserve during pre-judging window (<= 80 cr dev cap)", async () => {
    const stub = getGuardStub("judging-reserve-guard");
    const devDay = Date.parse("2026-12-28T10:00:00Z");

    // Spend exactly 80 credits across 8 IPs (10 cr/IP)
    for (let i = 0; i < 8; i += 1) {
      const res = await stub.reserveRestBudget({
        ipHash: `dev_ip_${i}`,
        estimatedCredits: 10,
        estimatedInputSeconds: 600,
        nowMs: devDay + i * 1000,
      });
      expect(res.ok).toBe(true);
    }

    // 9th IP trying even 0.5 credits before 2027-01-01 must be rejected to protect the 320-credit reserve
    const blocked = await stub.reserveRestBudget({
      ipHash: "dev_ip_9",
      estimatedCredits: 0.5,
      estimatedInputSeconds: 30,
      nowMs: devDay + 20_000,
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.reason).toBe("dev_budget_exhausted");
    }

    // Once Jan 1, 2027 judging opens, the protected 320-credit reserve becomes available (64 cr/day)
    const judgingDay1 = Date.parse("2027-01-01T09:00:00Z");
    const allowedOnJudging = await stub.reserveRestBudget({
      ipHash: "judge_ip_1",
      estimatedCredits: 5,
      estimatedInputSeconds: 300,
      nowMs: judgingDay1,
    });
    expect(allowedOnJudging.ok).toBe(true);
  });

  it("enforces 64 cr/day judging cap with automatic rollover of unused daily credits", async () => {
    const stub = getGuardStub("judging-rollover");
    const day1 = Date.parse("2027-01-01T12:00:00Z");
    const day2 = Date.parse("2027-01-02T12:00:00Z");

    // Spend 20 credits on Day 1 (2 IPs x 10 cr), leaving 44 cr unused
    for (let i = 0; i < 2; i += 1) {
      const r = await stub.reserveRestBudget({
        ipHash: `d1_ip_${i}`,
        estimatedCredits: 10,
        estimatedInputSeconds: 600,
        nowMs: day1 + i * 1000,
      });
      expect(r.ok).toBe(true);
    }

    // On Day 2, cumulative judging allowance = 128 cr -> 108 cr remaining!
    // Spend 100 credits across 10 IPs on Day 2 (exceeds single-day 64 cr thanks to rollover)
    for (let i = 0; i < 10; i += 1) {
      const r = await stub.reserveRestBudget({
        ipHash: `d2_ip_${i}`,
        estimatedCredits: 10,
        estimatedInputSeconds: 500,
        nowMs: day2 + i * 1000,
      });
      expect(r.ok).toBe(true);
    }

    // Spending 9 more credits on Day 2 would total 129 > 128 -> blocked
    const overRollover = await stub.reserveRestBudget({
      ipHash: "d2_ip_extra",
      estimatedCredits: 9,
      estimatedInputSeconds: 100,
      nowMs: day2 + 20_000,
    });
    expect(overRollover.ok).toBe(false);
    if (!overRollover.ok) {
      expect(overRollover.reason).toBe("daily_budget_exhausted");
    }
  });

  it("enforces 10 cr/IP/day cap, supports refunds, and enforces per-IP RPM anti-abuse cap", async () => {
    const stub = getGuardStub("ip-cap-and-rpm");
    const now = Date.parse("2027-01-02T15:00:00Z");

    const r1 = await stub.reserveRestBudget({
      ipHash: "judge_a",
      estimatedCredits: 8,
      estimatedInputSeconds: 200,
      nowMs: now,
    });
    expect(r1.ok).toBe(true);

    // 8 + 3 = 11 > 10 cr/IP/day
    const r2 = await stub.reserveRestBudget({
      ipHash: "judge_a",
      estimatedCredits: 3,
      estimatedInputSeconds: 100,
      nowMs: now + 1000,
    });
    expect(r2.ok).toBe(false);
    if (!r2.ok) {
      expect(r2.reason).toBe("ip_daily_budget_exhausted");
    }

    // Refunding 4 cr drops judge_a to 4 cr -> 3 cr reservation now succeeds
    await stub.refundRestBudget({
      ipHash: "judge_a",
      credits: 4,
      inputSeconds: 100,
      nowMs: now + 2000,
    });
    const r3 = await stub.reserveRestBudget({
      ipHash: "judge_a",
      estimatedCredits: 3,
      estimatedInputSeconds: 100,
      nowMs: now + 3000,
    });
    expect(r3.ok).toBe(true);

    // RPM guard (limit=3 for fast test)
    const minuteMs = Date.parse("2027-01-02T16:00:10Z");
    expect((await stub.checkAndConsumeRpm("byok_ip", 3, minuteMs)).ok).toBe(true);
    expect((await stub.checkAndConsumeRpm("byok_ip", 3, minuteMs + 100)).ok).toBe(true);
    expect((await stub.checkAndConsumeRpm("byok_ip", 3, minuteMs + 200)).ok).toBe(true);
    const rpm4 = await stub.checkAndConsumeRpm("byok_ip", 3, minuteMs + 300);
    expect(rpm4.ok).toBe(false);
    // Next minute resets cleanly
    expect((await stub.checkAndConsumeRpm("byok_ip", 3, minuteMs + 61_000)).ok).toBe(true);
  });

  it("schedules T+125s DO alarm and executes server-side DELETE /v1/realtime/calls/{call_id}", async () => {
    const stub = getGuardStub("alarm-kill-switch");
    const startMs = Date.now();

    const lease1 = await stub.acquireRealtimeLease({ ipHash: "zombie_ip_1", nowMs: startMs });
    expect(lease1.ok).toBe(true);
    if (!lease1.ok) throw new Error("expected lease1");

    const reg1 = await stub.registerRealtimeCall({
      leaseId: lease1.leaseId,
      callId: "call_zombie_99",
      nowMs: startMs,
    });
    expect(reg1.registered).toBe(true);
    expect(reg1.serverKillAt).toBe(startMs + 125_000);

    // Second staggered session due 60s later must NOT be killed by the first alarm
    const lease2 = await stub.acquireRealtimeLease({
      ipHash: "zombie_ip_2",
      nowMs: startMs + 60_000,
    });
    expect(lease2.ok).toBe(true);
    if (!lease2.ok) throw new Error("expected lease2");

    const reg2 = await stub.registerRealtimeCall({
      leaseId: lease2.leaseId,
      callId: "call_later_100",
      nowMs: startMs + 60_000,
    });
    expect(reg2.registered).toBe(true);
    expect(reg2.serverKillAt).toBe(startMs + 185_000);

    // Verify earliest scheduled alarm matches T+125s for lease1
    const scheduledAlarm = await runInDurableObject(stub, async (_inst, state) =>
      state.storage.getAlarm(),
    );
    expect(scheduledAlarm).toBe(startMs + 125_000);

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));

    // Trigger first alarm -> kills ONLY call_zombie_99 and reschedules for call_later_100
    const ran1 = await runDurableObjectAlarm(stub);
    expect(ran1).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl1, calledInit1] = fetchSpy.mock.calls[0]!;
    expect(String(calledUrl1)).toBe("https://api.sign-speak.com/v1/realtime/calls/call_zombie_99");
    expect((calledInit1 as RequestInit).method).toBe("DELETE");
    const headers1 = new Headers((calledInit1 as RequestInit).headers);
    expect(headers1.get("Authorization")).toBe("Bearer s8k_sk_test_server_secret_0001");

    // Lease2 remains active and rescheduled for T+185s
    const midSummary = await stub.getUsageSummary({ ipHash: "zombie_ip_1" });
    expect(midSummary.demoWindow.activeSessions).toBe(1);
    expect(midSummary.demoWindow.ipUsedCr).toBeGreaterThan(0);

    // Trigger second alarm -> kills call_later_100 and clears all active leases
    const ran2 = await runDurableObjectAlarm(stub);
    expect(ran2).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(String(fetchSpy.mock.calls[1]![0])).toBe(
      "https://api.sign-speak.com/v1/realtime/calls/call_later_100",
    );

    const finalSummary = await stub.getUsageSummary({ ipHash: "zombie_ip_1" });
    expect(finalSummary.demoWindow.activeSessions).toBe(0);
  });

  it("persists usage_cache in SQLite with 5-minute TTL freshness check", async () => {
    const stub = getGuardStub("usage-cache-ttl");
    const t0 = Date.parse("2027-01-01T10:00:00Z");

    await stub.setUsageCache(
      JSON.stringify({ inputSecondsUsed: 1200, creditsUsed: 18.5 }),
      t0,
    );

    const fresh = await stub.getUsageSummary({ ipHash: "u1", nowMs: t0 + 4 * 60 * 1000 });
    expect(fresh.usageCache?.fresh).toBe(true);
    expect(JSON.parse(fresh.usageCache!.payloadJson)).toEqual({
      inputSecondsUsed: 1200,
      creditsUsed: 18.5,
    });

    const stale = await stub.getUsageSummary({ ipHash: "u1", nowMs: t0 + 6 * 60 * 1000 });
    expect(stale.usageCache?.fresh).toBe(false);
  });
});
