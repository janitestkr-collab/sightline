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
    expect(tables).toContain("uploaded_files");
    expect(tables).not.toContain("decks");
    expect(tables).not.toContain("pin_threads");
    expect(tables).not.toContain("deck_rate_limits");
  });

  it("enforces <=1 live lease per IP and <=2 live leases globally, then frees slot on hangup", async () => {
    const stub = getGuardStub("concurrency-lock");
    const now = Date.parse("2026-12-26T12:00:00Z");

    const leaseA1 = await stub.acquireRealtimeLease({ ipHash: "ip_a", nowMs: now });
    expect(leaseA1.ok).toBe(true);
    if (!leaseA1.ok) throw new Error("expected leaseA1");
    await stub.registerRealtimeCall({
      leaseId: leaseA1.leaseId,
      ipHash: "ip_a",
      callId: "call_a1",
      nowMs: now + 500,
    });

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
      ipHash: "ip_a",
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
      ipHash: "zombie_ip_1",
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
      ipHash: "zombie_ip_2",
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

  it("enforces lease ipHash ownership and callId integrity on register and release (P0-4)", async () => {
    const stub = getGuardStub("p0-4-ownership");
    const t0 = Date.parse("2027-01-02T10:00:00Z");

    const lease = await stub.acquireRealtimeLease({ ipHash: "victim_ip", nowMs: t0 });
    expect(lease.ok).toBe(true);
    if (!lease.ok) throw new Error("expected lease");

    // Attacker IP cannot register a call onto victim's lease
    const hijackReg = await stub.registerRealtimeCall({
      leaseId: lease.leaseId,
      ipHash: "attacker_ip",
      callId: "call_hijack",
      nowMs: t0 + 1000,
    });
    expect(hijackReg.registered).toBe(false);

    // Victim IP registers genuine callId
    const ownerReg = await stub.registerRealtimeCall({
      leaseId: lease.leaseId,
      ipHash: "victim_ip",
      callId: "call_victim_real",
      nowMs: t0 + 2000,
    });
    expect(ownerReg.registered).toBe(true);

    // Attacker IP cannot release victim's lease even when guessing leaseId + callId
    const hijackRel = await stub.releaseRealtimeLease({
      leaseId: lease.leaseId,
      ipHash: "attacker_ip",
      callId: "call_victim_real",
      nowMs: t0 + 5000,
    });
    expect(hijackRel.ended).toBe(false);

    // Unknown leaseId with victim callId must NOT delete active_leases by call_id
    const orphanRel = await stub.releaseRealtimeLease({
      leaseId: "lease_nonexistent",
      ipHash: "attacker_ip",
      callId: "call_victim_real",
      nowMs: t0 + 6000,
    });
    expect(orphanRel.ended).toBe(false);

    // Owner supplying a mismatched callId must be rejected
    const mismatchRel = await stub.releaseRealtimeLease({
      leaseId: lease.leaseId,
      ipHash: "victim_ip",
      callId: "call_someone_else",
      nowMs: t0 + 7000,
    });
    expect(mismatchRel.ended).toBe(false);

    // Victim lease is still active after all invalid release attempts
    const stillActive = await stub.getUsageSummary({ ipHash: "victim_ip", nowMs: t0 + 8000 });
    expect(stillActive.demoWindow.activeSessions).toBe(1);

    // Owner release with matching callId succeeds and returns stored callId
    const okRel = await stub.releaseRealtimeLease({
      leaseId: lease.leaseId,
      ipHash: "victim_ip",
      callId: "call_victim_real",
      inputSeconds: 8,
      slgSeconds: 4,
      nowMs: t0 + 10_000,
    });
    expect(okRel.ended).toBe(true);
    expect(okRel.callId).toBe("call_victim_real");
  });

  it("bounds recorded realtime credits to server wall-clock elapsed time and conservative floor (P0-4)", async () => {
    const stub = getGuardStub("p0-4-wall-clock-bounds");
    const t0 = Date.parse("2027-01-02T11:00:00Z");

    // 1. Zero-credit bypass attempt: 60s registered call reporting 0s MUST record conservative floor (>= 0.5 cr)
    const l1 = await stub.acquireRealtimeLease({ ipHash: "ip_zero_bypass", nowMs: t0 });
    expect(l1.ok).toBe(true);
    if (!l1.ok) throw new Error("expected l1");
    await stub.registerRealtimeCall({
      leaseId: l1.leaseId,
      ipHash: "ip_zero_bypass",
      callId: "call_zero_1",
      nowMs: t0 + 500,
    });

    const r1 = await stub.releaseRealtimeLease({
      leaseId: l1.leaseId,
      ipHash: "ip_zero_bypass",
      callId: "call_zero_1",
      inputSeconds: 0,
      slgSeconds: 0,
      nowMs: t0 + 60_000,
    });
    expect(r1.ended).toBe(true);
    expect(r1.creditsRecorded).toBeGreaterThanOrEqual(0.5);
    expect(r1.creditsRecorded).toBeLessThanOrEqual(1.0);

    // 2. 240-credit DoS attempt: 2s registered call reporting 14400s MUST be clamped to wall-clock (<< 1 cr)
    const l2 = await stub.acquireRealtimeLease({ ipHash: "ip_dos_fast", nowMs: t0 + 70_000 });
    expect(l2.ok).toBe(true);
    if (!l2.ok) throw new Error("expected l2");
    await stub.registerRealtimeCall({
      leaseId: l2.leaseId,
      ipHash: "ip_dos_fast",
      callId: "call_dos_1",
      nowMs: t0 + 70_500,
    });

    const r2 = await stub.releaseRealtimeLease({
      leaseId: l2.leaseId,
      ipHash: "ip_dos_fast",
      callId: "call_dos_1",
      inputSeconds: 14_400,
      slgSeconds: 14_400,
      nowMs: t0 + 72_000,
    });
    expect(r2.ended).toBe(true);
    expect(r2.creditsRecorded).toBeGreaterThan(0);
    expect(r2.creditsRecorded).toBeLessThan(0.5);

    // 3. Long wall-clock (>120s) reporting 14400s MUST be bounded to true wall-clock elapsedSec (300s = 17.0 cr),
    // preventing both 14400s DoS inflation (816 cr) and delayed-teardown under-reporting (<= 6.8 cr)
    const l3 = await stub.acquireRealtimeLease({ ipHash: "ip_dos_long", nowMs: t0 + 100_000 });
    expect(l3.ok).toBe(true);
    if (!l3.ok) throw new Error("expected l3");
    await stub.registerRealtimeCall({
      leaseId: l3.leaseId,
      ipHash: "ip_dos_long",
      callId: "call_dos_2",
      nowMs: t0 + 101_000,
    });

    const r3 = await stub.releaseRealtimeLease({
      leaseId: l3.leaseId,
      ipHash: "ip_dos_long",
      callId: "call_dos_2",
      inputSeconds: 14_400,
      slgSeconds: 14_400,
      nowMs: t0 + 400_000,
    });
    expect(r3.ended).toBe(true);
    // 300s wall-clock ceiling: (300/60)*1.0 + (300/60)*2.4 = 5.0 + 12.0 = 17.0 cr (never 816 cr, never clamped to 6.8 cr)
    expect(r3.creditsRecorded).toBeCloseTo(17.0, 3);
    expect(r3.creditsRecorded).toBeGreaterThan(6.801);
    expect(r3.creditsRecorded).toBeLessThan(100);
  });

  it("keeps T+125s kill_at_ms & alarm immutable on repeated or delayed registerRealtimeCall and records uncapped wall-clock spend on delayed hangup (P1-1 / SEC-HIGH-1)", async () => {
    const stub = getGuardStub("p1-1-immutable-kill-switch");
    const t0 = Date.parse("2027-01-02T16:00:00Z");
    const expectedKillAt = t0 + 125_000;

    // 1. Repeated registerRealtimeCall with same callId MUST NOT advance serverKillAt or DO alarm
    const lease1 = await stub.acquireRealtimeLease({ ipHash: "ip_repeat_reg", nowMs: t0 });
    expect(lease1.ok).toBe(true);
    if (!lease1.ok) throw new Error("expected lease1");

    const regInitial = await stub.registerRealtimeCall({
      leaseId: lease1.leaseId,
      ipHash: "ip_repeat_reg",
      callId: "call_repeat_1",
      nowMs: t0 + 2_000,
    });
    expect(regInitial.registered).toBe(true);
    expect(regInitial.serverKillAt).toBe(expectedKillAt);

    const alarmAfterInitial = await runInDurableObject(stub, async (_inst, state) =>
      state.storage.getAlarm(),
    );
    expect(alarmAfterInitial).toBe(expectedKillAt);

    // Replay same callId at T0 + 100_000 -> serverKillAt and alarm MUST remain T0 + 125_000
    const regReplay = await stub.registerRealtimeCall({
      leaseId: lease1.leaseId,
      ipHash: "ip_repeat_reg",
      callId: "call_repeat_1",
      nowMs: t0 + 100_000,
    });
    expect(regReplay.registered).toBe(true);
    expect(regReplay.serverKillAt).toBe(expectedKillAt);

    const alarmAfterReplay = await runInDurableObject(stub, async (_inst, state) =>
      state.storage.getAlarm(),
    );
    expect(alarmAfterReplay).toBe(expectedKillAt);

    const storedKillAfterReplay = await runInDurableObject(stub, async (_inst, state) => {
      const row = state.storage.sql
        .exec<{ kill_at_ms: number }>("SELECT kill_at_ms FROM active_leases WHERE lease_id = ?", lease1.leaseId)
        .toArray()[0];
      return Number(row?.kill_at_ms ?? -1);
    });
    expect(storedKillAfterReplay).toBe(expectedKillAt);

    // Delayed hangup at T0 + 300_000 reporting 0s MUST account for uncapped wall-clock floor (150s -> 2.5 cr, not clamped to 1.0 cr)
    const delayedRelease = await stub.releaseRealtimeLease({
      leaseId: lease1.leaseId,
      ipHash: "ip_repeat_reg",
      callId: "call_repeat_1",
      inputSeconds: 0,
      slgSeconds: 0,
      nowMs: t0 + 300_000,
    });
    expect(delayedRelease.ok).toBe(true);
    expect(delayedRelease.ended).toBe(true);
    expect(delayedRelease.creditsRecorded).toBeCloseTo(2.5, 3);

    // 2. Delayed initial registerRealtimeCall at T0 + 100_000 MUST anchor immutably to created_at_ms + 125_000
    const t2 = t0 + 400_000;
    const expectedKillAt2 = t2 + 125_000;
    const lease2 = await stub.acquireRealtimeLease({ ipHash: "ip_delayed_reg", nowMs: t2 });
    expect(lease2.ok).toBe(true);
    if (!lease2.ok) throw new Error("expected lease2");

    const delayedInitReg = await stub.registerRealtimeCall({
      leaseId: lease2.leaseId,
      ipHash: "ip_delayed_reg",
      callId: "call_delayed_init",
      nowMs: t2 + 100_000,
    });
    expect(delayedInitReg.registered).toBe(true);
    expect(delayedInitReg.serverKillAt).toBe(expectedKillAt2);

    const alarmAfterDelayedInit = await runInDurableObject(stub, async (_inst, state) =>
      state.storage.getAlarm(),
    );
    expect(alarmAfterDelayedInit).toBe(expectedKillAt2);

    // 3. Lease tightened by early unregistered hangup (T + 60_000) MUST NOT be extended back to T + 125_000 on later register
    const t3 = t0 + 600_000;
    const lease3 = await stub.acquireRealtimeLease({ ipHash: "ip_tightened_reg", nowMs: t3 });
    expect(lease3.ok).toBe(true);
    if (!lease3.ok) throw new Error("expected lease3");

    const earlyLock = await stub.releaseRealtimeLease({
      leaseId: lease3.leaseId,
      ipHash: "ip_tightened_reg",
      nowMs: t3 + 2_000,
    });
    expect(earlyLock.ok).toBe(false);

    const regAfterTighten = await stub.registerRealtimeCall({
      leaseId: lease3.leaseId,
      ipHash: "ip_tightened_reg",
      callId: "call_after_tighten",
      nowMs: t3 + 10_000,
    });
    expect(regAfterTighten.registered).toBe(true);
    expect(regAfterTighten.serverKillAt).toBe(t3 + 60_000);
  });

  it("reconciles upstream cached usage into checkBudgetCapacity and enforces daily caps after 2027-01-05 (P1-7)", async () => {
    const stub = getGuardStub("p1-7-reconcile-and-post-judging");

    // Pre-judging: local daily_spend is 0, but upstream usage_cache already reports 80 cr used
    const preJudgingDay = Date.parse("2026-12-29T12:00:00Z");
    await stub.setUsageCache(
      JSON.stringify({
        inputSecondsUsed: 4_000,
        inputSecondsCap: 36_000,
        creditsUsed: 80,
        creditsBudget: 400,
      }),
      preJudgingDay,
    );

    const preBlocked = await stub.reserveRestBudget({
      ipHash: "pre_ip_1",
      estimatedCredits: 0.5,
      estimatedInputSeconds: 30,
      nowMs: preJudgingDay + 1000,
    });
    expect(preBlocked.ok).toBe(false);
    if (!preBlocked.ok) {
      expect(preBlocked.reason).toBe("dev_budget_exhausted");
    }

    // Account-level ceiling reconciliation during judging (399.5 cr already cached upstream)
    const judgingDay = Date.parse("2027-01-02T12:00:00Z");
    await stub.setUsageCache(
      JSON.stringify({
        inputSecondsUsed: 20_000,
        inputSecondsCap: 36_000,
        creditsUsed: 399.5,
        creditsBudget: 400,
      }),
      judgingDay,
    );
    const acctBlocked = await stub.reserveRestBudget({
      ipHash: "judge_ip_over",
      estimatedCredits: 1,
      estimatedInputSeconds: 30,
      nowMs: judgingDay + 1000,
    });
    expect(acctBlocked.ok).toBe(false);
    if (!acctBlocked.ok) {
      expect(acctBlocked.reason).toBe("account_quota_exhausted");
    }

    // Post-judging (after 2027-01-05): daily 64 cr cap MUST remain enforced
    const postStub = getGuardStub("p1-7-post-judging-daily-cap");
    const postDay = Date.parse("2027-01-10T12:00:00Z");
    for (let i = 0; i < 6; i += 1) {
      const ok = await postStub.reserveRestBudget({
        ipHash: `post_ip_${i}`,
        estimatedCredits: 10,
        estimatedInputSeconds: 400,
        nowMs: postDay + i * 1000,
      });
      expect(ok.ok).toBe(true);
    }
    const ok4 = await postStub.reserveRestBudget({
      ipHash: "post_ip_6",
      estimatedCredits: 4,
      estimatedInputSeconds: 100,
      nowMs: postDay + 7000,
    });
    expect(ok4.ok).toBe(true);

    // 65th credit on 2027-01-10 must be rejected with daily_budget_exhausted
    const postBlocked = await postStub.reserveRestBudget({
      ipHash: "post_ip_7",
      estimatedCredits: 1,
      estimatedInputSeconds: 60,
      nowMs: postDay + 8000,
    });
    expect(postBlocked.ok).toBe(false);
    if (!postBlocked.ok) {
      expect(postBlocked.reason).toBe("daily_budget_exhausted");
    }
  });

  it("refuses early slot-freeing on unregistered hangup before client_secret expiry, keeps alarm active, and charges 0.5 cr floor (P1-2)", async () => {
    const stub = getGuardStub("p1-2-unregistered-hangup-lock");
    const t0 = Date.parse("2027-01-02T12:00:00Z");

    const lease = await stub.acquireRealtimeLease({ ipHash: "attacker_ip", nowMs: t0 });
    expect(lease.ok).toBe(true);
    if (!lease.ok) throw new Error("expected lease");

    // Attacker skips registerRealtimeCall and calls releaseRealtimeLease at T+1s with 0s reported
    const earlyHangup = await stub.releaseRealtimeLease({
      leaseId: lease.leaseId,
      ipHash: "attacker_ip",
      inputSeconds: 0,
      slgSeconds: 0,
      nowMs: t0 + 1_000,
    });
    expect(earlyHangup.ok).toBe(false);
    expect(earlyHangup.ended).toBe(false);

    // Concurrency slot MUST remain locked until created_at_ms + 60_000
    const summaryLocked = await stub.getUsageSummary({ ipHash: "attacker_ip", nowMs: t0 + 2_000 });
    expect(summaryLocked.demoWindow.activeSessions).toBe(1);
    expect(summaryLocked.demoWindow.ipUsedCr).toBeGreaterThanOrEqual(0.5);

    const secondAttempt = await stub.acquireRealtimeLease({
      ipHash: "attacker_ip",
      nowMs: t0 + 3_000,
    });
    expect(secondAttempt.ok).toBe(false);
    if (!secondAttempt.ok) {
      expect(secondAttempt.reason).toBe("ip_concurrency_limit");
    }

    // Alarm MUST still be scheduled (not cleared!)
    const alarmAt = await runInDurableObject(stub, async (_inst, state) =>
      state.storage.getAlarm(),
    );
    expect(alarmAt).not.toBeNull();
    expect(alarmAt!).toBeGreaterThanOrEqual(t0 + 60_000);

    // Repeated early hangup does not double-charge the 0.5 cr floor and still keeps slot locked
    const repeatEarly = await stub.releaseRealtimeLease({
      leaseId: lease.leaseId,
      ipHash: "attacker_ip",
      inputSeconds: 0,
      slgSeconds: 0,
      nowMs: t0 + 10_000,
    });
    expect(repeatEarly.ok).toBe(false);
    const summaryRepeat = await stub.getUsageSummary({ ipHash: "attacker_ip", nowMs: t0 + 11_000 });
    expect(summaryRepeat.demoWindow.ipUsedCr).toBeCloseTo(0.5, 3);

    // Once client_secret has expired (>= T + 60_000), release succeeds without double-charging floor
    const afterExpiry = await stub.releaseRealtimeLease({
      leaseId: lease.leaseId,
      ipHash: "attacker_ip",
      inputSeconds: 0,
      slgSeconds: 0,
      nowMs: t0 + 60_000,
    });
    expect(afterExpiry.ok).toBe(true);
    expect(afterExpiry.ended).toBe(true);

    const summaryAfter = await stub.getUsageSummary({ ipHash: "attacker_ip", nowMs: t0 + 61_000 });
    expect(summaryAfter.demoWindow.activeSessions).toBe(0);
    expect(summaryAfter.demoWindow.ipUsedCr).toBeCloseTo(0.5, 3);
  });

  it("records abandoned fallback spend before pruning expired unregistered leases in acquireRealtimeLease (P2-3)", async () => {
    const stub = getGuardStub("p2-3-prune-abandoned-spend");
    const t0 = Date.parse("2027-01-02T14:00:00Z");

    const lease1 = await stub.acquireRealtimeLease({ ipHash: "abandon_ip", nowMs: t0 });
    expect(lease1.ok).toBe(true);

    // Lease expires past T+125s without alarm running first; next acquireRealtimeLease prunes it
    const lease2 = await stub.acquireRealtimeLease({
      ipHash: "other_ip",
      nowMs: t0 + 130_000,
    });
    expect(lease2.ok).toBe(true);

    // Abandoned IP MUST have fallback spend (1.82 cr) recorded rather than silently dropped at 0 cr
    const summary = await stub.getUsageSummary({ ipHash: "abandon_ip", nowMs: t0 + 131_000 });
    expect(summary.demoWindow.ipUsedCr).toBeCloseTo(1.82, 2);
    expect(summary.demoWindow.totalInputSecEst).toBeGreaterThanOrEqual(60);
  });

  it("tracks uploaded_files per (file_id, ip_hash), prunes entries >24h, and separates releaseFailedMintLease rollback (P1-1, P1-2)", async () => {
    const stub = getGuardStub("p1-1-uploaded-files-and-mint-rollback");
    const t0 = Date.parse("2027-01-02T15:00:00Z");

    await stub.recordUploadedFile({
      fileId: "file_owner_60s",
      ipHash: "owner_ip",
      durationSec: 60,
      nowMs: t0,
    });

    // Owner lookup returns exact server-recorded duration
    expect(
      await stub.lookupUploadedFile({
        fileId: "file_owner_60s",
        ipHash: "owner_ip",
        nowMs: t0 + 60_000,
      }),
    ).toEqual({ status: "found", durationSec: 60 });

    // Other IP sees wrong_owner
    expect(
      await stub.lookupUploadedFile({
        fileId: "file_owner_60s",
        ipHash: "other_ip",
        nowMs: t0 + 60_000,
      }),
    ).toEqual({ status: "wrong_owner", durationSec: null });

    // >24h later entry is automatically pruned
    expect(
      await stub.lookupUploadedFile({
        fileId: "file_owner_60s",
        ipHash: "owner_ip",
        nowMs: t0 + 86_400_001,
      }),
    ).toEqual({ status: "not_found", durationSec: null });

    // releaseFailedMintLease clears unregistered lease at 0 credits
    const mintLease = await stub.acquireRealtimeLease({ ipHash: "mint_fail_ip", nowMs: t0 });
    expect(mintLease.ok).toBe(true);
    if (!mintLease.ok) throw new Error("expected mintLease");

    const rollback = await stub.releaseFailedMintLease({
      leaseId: mintLease.leaseId,
      ipHash: "mint_fail_ip",
    });
    expect(rollback).toEqual({ ok: true, released: true });
    const afterRollback = await stub.getUsageSummary({ ipHash: "mint_fail_ip", nowMs: t0 + 1000 });
    expect(afterRollback.demoWindow.activeSessions).toBe(0);
    expect(afterRollback.demoWindow.ipUsedCr).toBe(0);

    // releaseFailedMintLease MUST refuse to clear an already-registered call
    const liveLease = await stub.acquireRealtimeLease({ ipHash: "mint_live_ip", nowMs: t0 + 2000 });
    expect(liveLease.ok).toBe(true);
    if (!liveLease.ok) throw new Error("expected liveLease");
    await stub.registerRealtimeCall({
      leaseId: liveLease.leaseId,
      ipHash: "mint_live_ip",
      callId: "call_already_live",
      nowMs: t0 + 2500,
    });
    expect(
      await stub.releaseFailedMintLease({
        leaseId: liveLease.leaseId,
        ipHash: "mint_live_ip",
      }),
    ).toEqual({ ok: false, released: false });
  });
});
