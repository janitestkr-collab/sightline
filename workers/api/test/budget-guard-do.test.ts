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

    // 3. Long wall-clock (>120s) reporting 14400s MUST still be capped at 120s (<= 6.8 cr, never 240 cr)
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
    expect(r3.creditsRecorded).toBeLessThanOrEqual(6.801);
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

function makeDeckPayloadJson(pinIds: string[] = ["pin-1"], title = "JWST Optics"): string {
  return JSON.stringify({
    schemaVersion: 2,
    slug: "jwst-optics",
    shortLabel: "JWST Optics",
    title,
    subtitle: "Infrared space telescope optics.",
    sourceKind: "builtin",
    plateImage: "/exhibits/jwst-optics.jpg",
    plateAlt: "JWST optical path diagram.",
    aspectWidth: 1600,
    aspectHeight: 900,
    pageCount: 1,
    currentPage: 1,
    attribution: {
      author: "NASA",
      license: "Public Domain",
      date: "2022-07-12",
    },
    glossary: ["JWST", "Beryllium"],
    pins: pinIds.map((id, idx) => ({
      id,
      index: idx + 1,
      x: 0.35,
      y: 0.4,
      radius: 0.13,
      pageNumber: 1,
      origin: "builtin",
      title: `Pin ${idx + 1}`,
      summary: "Summary text.",
      signingScript: "Signing script text.",
      glossaryTerms: ["JWST"],
      annotations: [],
    })),
  });
}

describe("BudgetGuardDO v2 isolated cloud decks & pin_threads SQLite persistence", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("initializes decks, pin_threads, and deck_rate_limits tables with PRAGMA foreign_keys = ON cascade", async () => {
    const stub = getGuardStub("v2-decks-schema-check");

    const { tables, foreignKeysOn } = await runInDurableObject(
      stub,
      async (_instance: BudgetGuardDO, state) => {
        const rows = state.storage.sql
          .exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
          .toArray();
        const fkRow = state.storage.sql
          .exec<{ foreign_keys: number }>("PRAGMA foreign_keys")
          .toArray()[0];
        return {
          tables: rows.map((r) => r.name),
          foreignKeysOn: Number(fkRow?.foreign_keys ?? 0),
        };
      },
    );

    expect(tables).toContain("decks");
    expect(tables).toContain("pin_threads");
    expect(tables).toContain("deck_rate_limits");
    expect(foreignKeysOn).toBe(1);

    // Verify ON DELETE CASCADE removes child pin_threads when parent deck is deleted
    const payloadJson = makeDeckPayloadJson(["pin-1"]);
    const saved = await stub.saveDeck({
      slug: "jwst-optics",
      title: "JWST Optics",
      payloadJson,
      payloadBytes: new TextEncoder().encode(payloadJson).byteLength,
      ipHash: "author_fk",
      initialThreads: [
        {
          pinId: "pin-1",
          authorRole: "deaf_signer",
          authorLabel: "Visitor",
          language: "en",
          bodyText: "How cold is the mirror?",
          sourceModality: "slr_live",
          slgSigned: false,
        },
      ],
      nowMs: 1_796_161_000_000,
    });
    expect(saved.threadCount).toBe(1);

    const remainingThreads = await runInDurableObject(
      stub,
      async (_instance: BudgetGuardDO, state) => {
        state.storage.sql.exec("PRAGMA foreign_keys = ON;");
        state.storage.sql.exec("DELETE FROM decks WHERE deck_id = ?", saved.deckId);
        const row = state.storage.sql
          .exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM pin_threads WHERE deck_id = ?", saved.deckId)
          .toArray()[0];
        return Number(row?.cnt ?? -1);
      },
    );
    expect(remainingThreads).toBe(0);
  });

  it("enforces checkDeckRpm strictly inside deck_rate_limits with zero touch to credit ledger tables", async () => {
    const stub = getGuardStub("v2-decks-rpm-isolated");
    const t0 = Date.parse("2027-01-02T12:00:10Z");

    // Exhaust deck_write (limit 3 for fast unit test)
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_write", limit: 3, nowMs: t0 })).ok,
    ).toBe(true);
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_write", limit: 3, nowMs: t0 + 100 })).ok,
    ).toBe(true);
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_write", limit: 3, nowMs: t0 + 200 })).ok,
    ).toBe(true);
    const blockedWrite = await stub.checkDeckRpm({
      ipHash: "deck_ip_1",
      kind: "deck_write",
      limit: 3,
      nowMs: t0 + 300,
    });
    expect(blockedWrite.ok).toBe(false);
    expect(blockedWrite.retryAfterSec).toBeGreaterThanOrEqual(1);

    // deck_read uses independent read_count column in the same minute
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_read", limit: 2, nowMs: t0 + 400 })).ok,
    ).toBe(true);
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_read", limit: 2, nowMs: t0 + 500 })).ok,
    ).toBe(true);
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_read", limit: 2, nowMs: t0 + 600 })).ok,
    ).toBe(false);

    // Next minute resets both write_count and read_count cleanly
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_write", limit: 3, nowMs: t0 + 61_000 })).ok,
    ).toBe(true);
    expect(
      (await stub.checkDeckRpm({ ipHash: "deck_ip_1", kind: "deck_read", limit: 2, nowMs: t0 + 61_100 })).ok,
    ).toBe(true);

    // Credit ledger tables remain completely empty
    const ledgerCounts = await runInDurableObject(stub, async (_inst, state) => {
      const count = (tbl: string) =>
        Number(
          state.storage.sql
            .exec<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM ${tbl}`)
            .toArray()[0]?.cnt ?? -1,
        );
      return {
        activeLeases: count("active_leases"),
        dailySpend: count("daily_spend"),
        ipDailySpend: count("ip_daily_spend"),
        usageCache: count("usage_cache"),
        uploadedFiles: count("uploaded_files"),
        alarm: await state.storage.getAlarm(),
      };
    });
    expect(ledgerCounts).toEqual({
      activeLeases: 0,
      dailySpend: 0,
      ipDailySpend: 0,
      usageCache: 0,
      uploadedFiles: 0,
      alarm: null,
    });
  });

  it("enforces cryptographic editToken auth (same-NAT fork protection, cross-IP token updates, hash-only storage) and initialThreads deduplication", async () => {
    const stub = getGuardStub("v2-decks-update-and-fork");
    const t0 = 1_796_162_000_000;
    const payloadV1 = makeDeckPayloadJson(["pin-1", "pin-2"], "Original Title");

    const created = await stub.saveDeck({
      slug: "jwst-optics",
      title: "Original Title",
      payloadJson: payloadV1,
      payloadBytes: new TextEncoder().encode(payloadV1).byteLength,
      ipHash: "owner_ip",
      initialThreads: [
        {
          pinId: "pin-1",
          authorRole: "deaf_signer",
          authorLabel: "Signer A",
          language: "en",
          bodyText: "First question",
          sourceModality: "slr_live",
          slgSigned: false,
        },
        // Exact duplicate should be deduplicated
        {
          pinId: "pin-1",
          authorRole: "deaf_signer",
          authorLabel: "Signer A",
          language: "en",
          bodyText: "First question",
          sourceModality: "slr_live",
          slgSigned: false,
        },
        // Non-existent pinId should be filtered out
        {
          pinId: "pin-does-not-exist",
          authorRole: "curator",
          authorLabel: "Curator",
          language: "en",
          bodyText: "Orphan thread",
          sourceModality: "curated",
          slgSigned: false,
        },
      ],
      nowMs: t0,
    });

    expect(created.deckId).toMatch(/^deck_[a-z0-9]{10,24}$/);
    expect(created.forked).toBe(false);
    expect(created.threadCount).toBe(1);
    expect(created.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    // Verify ONLY the SHA-256 hex digest is stored in SQLite (never plaintext editToken)
    const expectedHash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(created.editToken!)),
      ),
    )
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const storedHash = await runInDurableObject(stub, async (_inst, state) => {
      const row = state.storage.sql
        .exec<{ edit_token_hash: string | null }>(
          "SELECT edit_token_hash FROM decks WHERE deck_id = ?",
          created.deckId,
        )
        .toArray()[0];
      return row?.edit_token_hash ?? null;
    });
    expect(storedHash).toBe(expectedHash);
    expect(storedHash).not.toBe(created.editToken);

    // Append another thread
    const appended = await stub.appendPinThread({
      deckId: created.deckId,
      pinId: "pin-2",
      authorRole: "hearing_partner",
      authorLabel: "Docent",
      language: "en",
      bodyText: "Second message",
      sourceModality: "typed_reply",
      slgSigned: true,
      nowMs: t0 + 1_000,
    });
    expect(appended.ok).toBe(true);
    if (!appended.ok) throw new Error("expected appended thread");
    expect(appended.deckThreadCount).toBe(2);

    // Same NAT IP WITHOUT editToken MUST fork (closes shared school/museum NAT overwrite)
    const payloadSameNatNoToken = makeDeckPayloadJson(["pin-1"], "Same-NAT Missing Token Fork");
    const sameNatForkMissing = await stub.saveDeck({
      requestedDeckId: created.deckId,
      slug: "jwst-optics",
      title: "Same-NAT Missing Token Fork",
      payloadJson: payloadSameNatNoToken,
      payloadBytes: new TextEncoder().encode(payloadSameNatNoToken).byteLength,
      ipHash: "owner_ip",
      nowMs: t0 + 1_500,
    });
    expect(sameNatForkMissing.forked).toBe(true);
    expect(sameNatForkMissing.deckId).not.toBe(created.deckId);
    expect(sameNatForkMissing.editToken).toMatch(/^edt_[a-f0-9]{64}$/);
    expect(sameNatForkMissing.editToken).not.toBe(created.editToken);

    // Same NAT IP WITH wrong editToken MUST also fork
    const payloadSameNatBadToken = makeDeckPayloadJson(["pin-1"], "Same-NAT Bad Token Fork");
    const sameNatForkBad = await stub.saveDeck({
      requestedDeckId: created.deckId,
      editToken: `edt_${"0".repeat(64)}`,
      slug: "jwst-optics",
      title: "Same-NAT Bad Token Fork",
      payloadJson: payloadSameNatBadToken,
      payloadBytes: new TextEncoder().encode(payloadSameNatBadToken).byteLength,
      ipHash: "owner_ip",
      nowMs: t0 + 1_800,
    });
    expect(sameNatForkBad.forked).toBe(true);
    expect(sameNatForkBad.deckId).not.toBe(created.deckId);
    expect(sameNatForkBad.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    // Authorized update WITH matching editToken succeeds in place (even from a different IP!)
    // and omits re-issuing editToken while preserving both existing threads
    const payloadV2 = makeDeckPayloadJson(["pin-1", "pin-2"], "Updated Title");
    const updated = await stub.saveDeck({
      requestedDeckId: created.deckId,
      editToken: created.editToken,
      slug: "jwst-optics",
      title: "Updated Title",
      payloadJson: payloadV2,
      payloadBytes: new TextEncoder().encode(payloadV2).byteLength,
      ipHash: "school_wifi_ip",
      nowMs: t0 + 2_000,
    });
    expect(updated.deckId).toBe(created.deckId);
    expect(updated.forked).toBe(false);
    expect(updated.editToken).toBeUndefined();
    expect(updated.createdAtMs).toBe(t0);
    expect(updated.updatedAtMs).toBe(t0 + 2_000);
    expect(updated.threadCount).toBe(2);

    // Different IP without token targeting owner's deckId MUST fork and leave original untouched
    const payloadFork = makeDeckPayloadJson(["pin-1"], "Forked Title");
    const forked = await stub.saveDeck({
      requestedDeckId: created.deckId,
      slug: "jwst-optics",
      title: "Forked Title",
      payloadJson: payloadFork,
      payloadBytes: new TextEncoder().encode(payloadFork).byteLength,
      ipHash: "other_ip",
      nowMs: t0 + 3_000,
    });
    expect(forked.forked).toBe(true);
    expect(forked.deckId).not.toBe(created.deckId);
    expect(forked.deckId).toMatch(/^deck_[a-z0-9]{10,24}$/);
    expect(forked.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    const originalAfterFork = await stub.getDeckWithThreads(created.deckId);
    expect(originalAfterFork).not.toBeNull();
    expect(originalAfterFork!.title).toBe("Updated Title");
    expect(originalAfterFork!.threads).toHaveLength(2);
    expect("editToken" in (originalAfterFork as unknown as Record<string, unknown>)).toBe(false);
    expect("edit_token_hash" in (originalAfterFork as unknown as Record<string, unknown>)).toBe(false);
  });

  it("enforces appendPinThread deck_not_found, pin_not_found, and 200-thread ceiling", async () => {
    const stub = getGuardStub("v2-decks-thread-limits");
    const t0 = 1_796_163_000_000;

    const missingDeck = await stub.appendPinThread({
      deckId: "deck_missing00001",
      pinId: "pin-1",
      authorRole: "curator",
      authorLabel: "Curator",
      language: "en",
      bodyText: "Hello",
      sourceModality: "curated",
      slgSigned: false,
      nowMs: t0,
    });
    expect(missingDeck).toEqual({ ok: false, reason: "deck_not_found" });

    const payloadJson = makeDeckPayloadJson(["pin-1"]);
    const saved = await stub.saveDeck({
      slug: "jwst-optics",
      title: "Thread Limit Deck",
      payloadJson,
      payloadBytes: new TextEncoder().encode(payloadJson).byteLength,
      ipHash: "ip_thr",
      nowMs: t0,
    });

    const missingPin = await stub.appendPinThread({
      deckId: saved.deckId,
      pinId: "pin-999",
      authorRole: "curator",
      authorLabel: "Curator",
      language: "en",
      bodyText: "Wrong pin",
      sourceModality: "curated",
      slgSigned: false,
      nowMs: t0 + 100,
    });
    expect(missingPin).toEqual({ ok: false, reason: "pin_not_found" });

    // Seed 199 threads directly in SQLite so test runs fast, then verify 200th succeeds and 201st fails
    await runInDurableObject(stub, async (_inst, state) => {
      for (let i = 0; i < 199; i += 1) {
        state.storage.sql.exec(
          `INSERT INTO pin_threads
            (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
           VALUES (?, ?, 'pin-1', 'curator', 'Curator', 'en', ?, NULL, 'curated', 0, ?)`,
          `thr_seed_${String(i).padStart(6, "0")}`,
          saved.deckId,
          `Message ${i}`,
          t0 + i + 1,
        );
      }
    });

    const msg200 = await stub.appendPinThread({
      deckId: saved.deckId,
      pinId: "pin-1",
      authorRole: "deaf_signer",
      authorLabel: "Visitor",
      language: "en",
      bodyText: "Message 200",
      sourceModality: "slr_live",
      slgSigned: false,
      nowMs: t0 + 10_000,
    });
    expect(msg200.ok).toBe(true);
    if (!msg200.ok) throw new Error("expected 200th thread");
    expect(msg200.deckThreadCount).toBe(200);

    const msg201 = await stub.appendPinThread({
      deckId: saved.deckId,
      pinId: "pin-1",
      authorRole: "deaf_signer",
      authorLabel: "Visitor",
      language: "en",
      bodyText: "Message 201",
      sourceModality: "slr_live",
      slgSigned: false,
      nowMs: t0 + 11_000,
    });
    expect(msg201).toEqual({ ok: false, reason: "thread_limit_reached" });
  });

  it("prunes oldest 10 decks via LRU (cascading pin_threads) once global count reaches 500", async () => {
    const stub = getGuardStub("v2-decks-lru-pruning");
    const t0 = 1_796_164_000_000;
    const payloadJson = makeDeckPayloadJson(["pin-1"], "Seeded Deck");
    const payloadBytes = new TextEncoder().encode(payloadJson).byteLength;

    // Seed 500 decks directly with ascending updated_at_ms, plus child threads on the oldest 10
    await runInDurableObject(stub, async (_inst, state) => {
      state.storage.sql.exec("PRAGMA foreign_keys = ON;");
      for (let i = 0; i < 500; i += 1) {
        const deckId = `deck_lru_${String(i).padStart(6, "0")}`;
        const ts = t0 + i * 1000;
        state.storage.sql.exec(
          `INSERT INTO decks (deck_id, slug, title, payload_json, payload_bytes, creator_ip_hash, created_at_ms, updated_at_ms)
           VALUES (?, 'jwst-optics', ?, ?, ?, 'seed_ip', ?, ?)`,
          deckId,
          `Deck ${i}`,
          payloadJson,
          payloadBytes,
          ts,
          ts,
        );
        if (i < 12) {
          state.storage.sql.exec(
            `INSERT INTO pin_threads
              (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
             VALUES (?, ?, 'pin-1', 'curator', 'Curator', 'en', 'Child thread', NULL, 'curated', 0, ?)`,
            `thr_lru_${String(i).padStart(6, "0")}`,
            deckId,
            ts,
          );
        }
      }
    });

    // Inserting 501st deck MUST evict oldest 10 (0..9) + cascade their pin_threads, leaving 491 decks
    const created501 = await stub.saveDeck({
      slug: "jwst-optics",
      title: "Deck 501",
      payloadJson,
      payloadBytes,
      ipHash: "fresh_ip",
      nowMs: t0 + 600_000,
    });
    expect(created501.deckId).toMatch(/^deck_[a-z0-9]{10,24}$/);

    const stateCheck = await runInDurableObject(stub, async (_inst, state) => {
      const deckCnt = Number(
        state.storage.sql.exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM decks").toArray()[0]?.cnt ?? -1,
      );
      const threadCnt = Number(
        state.storage.sql.exec<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM pin_threads").toArray()[0]?.cnt ?? -1,
      );
      return { deckCnt, threadCnt };
    });

    expect(stateCheck.deckCnt).toBe(491);
    // Only threads for deck 10 and 11 survive (0..9 cascaded cleanly)
    expect(stateCheck.threadCnt).toBe(2);
    expect(await stub.getDeckWithThreads("deck_lru_000000")).toBeNull();
    expect(await stub.getDeckWithThreads("deck_lru_000009")).toBeNull();
    expect(await stub.getDeckWithThreads("deck_lru_000010")).not.toBeNull();
    expect(await stub.getDeckWithThreads(created501.deckId)).not.toBeNull();
  });

  it("tracks deck_write_count, thread_write_count, and read_count independently and prunes stale deck_rate_limits rows > 5 min old", async () => {
    const stub = getGuardStub("v12-rpm-separate-and-evict");
    const t0 = Date.parse("2027-01-03T10:00:10Z");

    // Exhaust thread_write (20/min) -> 21st blocked
    for (let i = 0; i < 20; i += 1) {
      expect(
        (
          await stub.checkDeckRpm({
            ipHash: "shared_nat_ip",
            kind: "thread_write",
            limit: 20,
            nowMs: t0 + i * 10,
          })
        ).ok,
      ).toBe(true);
    }
    expect(
      (
        await stub.checkDeckRpm({
          ipHash: "shared_nat_ip",
          kind: "thread_write",
          limit: 20,
          nowMs: t0 + 500,
        })
      ).ok,
    ).toBe(false);

    // deck_write_count MUST still be 0 in the same minute (full 15/min available)
    for (let i = 0; i < 15; i += 1) {
      expect(
        (
          await stub.checkDeckRpm({
            ipHash: "shared_nat_ip",
            kind: "deck_write",
            limit: 15,
            nowMs: t0 + 1000 + i * 10,
          })
        ).ok,
      ).toBe(true);
    }
    expect(
      (
        await stub.checkDeckRpm({
          ipHash: "shared_nat_ip",
          kind: "deck_write",
          limit: 15,
          nowMs: t0 + 2000,
        })
      ).ok,
    ).toBe(false);

    // read_count remains independent too
    expect(
      (
        await stub.checkDeckRpm({
          ipHash: "shared_nat_ip",
          kind: "deck_read",
          limit: 60,
          nowMs: t0 + 2100,
        })
      ).ok,
    ).toBe(true);

    // Seed another IP at t0 + 2 min (only 4 min old at t0 + 6 min) and verify >5 min stale eviction
    await stub.checkDeckRpm({
      ipHash: "recent_ip",
      kind: "deck_read",
      limit: 60,
      nowMs: t0 + 2 * 60_000,
    });

    // At t0 + 6 min, shared_nat_ip (windowMin - 6 < windowMin - 5) MUST be pruned, while recent_ip (windowMin - 4) stays
    await stub.checkDeckRpm({
      ipHash: "trigger_ip",
      kind: "deck_read",
      limit: 60,
      nowMs: t0 + 6 * 60_000,
    });

    const remainingIps = await runInDurableObject(stub, async (_inst, state) =>
      state.storage.sql
        .exec<{ ip_hash: string }>("SELECT ip_hash FROM deck_rate_limits ORDER BY ip_hash")
        .toArray()
        .map((r) => r.ip_hash),
    );
    expect(remainingIps).toEqual(["recent_ip", "trigger_ip"]);
    expect(remainingIps).not.toContain("shared_nat_ip");
  }, 20_000);

  it("atomically prunes orphaned pin_threads on authorized pin removal and reclaims MAX_THREADS_PER_DECK", async () => {
    const stub = getGuardStub("v12-orphan-thread-pruning");
    const t0 = 1_796_165_000_000;
    const payloadTwoPins = makeDeckPayloadJson(["pin-1", "pin-2"], "Two Pin Deck");

    const created = await stub.saveDeck({
      slug: "jwst-optics",
      title: "Two Pin Deck",
      payloadJson: payloadTwoPins,
      payloadBytes: new TextEncoder().encode(payloadTwoPins).byteLength,
      ipHash: "teacher_ip",
      nowMs: t0,
    });
    expect(created.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    // Fill to MAX_THREADS_PER_DECK (200): 50 on pin-1, 150 on pin-2
    await runInDurableObject(stub, async (_inst, state) => {
      for (let i = 0; i < 200; i += 1) {
        const pinId = i < 50 ? "pin-1" : "pin-2";
        state.storage.sql.exec(
          `INSERT INTO pin_threads
            (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
           VALUES (?, ?, ?, 'curator', 'Curator', 'en', ?, NULL, 'curated', 0, ?)`,
          `thr_orph_${String(i).padStart(6, "0")}`,
          created.deckId,
          pinId,
          `Message ${i}`,
          t0 + i + 1,
        );
      }
    });

    // Confirm ceiling reached before pruning
    expect(
      await stub.appendPinThread({
        deckId: created.deckId,
        pinId: "pin-1",
        authorRole: "deaf_signer",
        authorLabel: "Student",
        language: "en",
        bodyText: "Should hit cap",
        sourceModality: "slr_live",
        slgSigned: false,
        nowMs: t0 + 1_000,
      }),
    ).toEqual({ ok: false, reason: "thread_limit_reached" });

    // Unauthorized same-IP save removing pin-2 forks and MUST NOT prune original threads
    const payloadOnePin = makeDeckPayloadJson(["pin-1"], "One Pin Deck");
    const unauthorizedFork = await stub.saveDeck({
      requestedDeckId: created.deckId,
      slug: "jwst-optics",
      title: "One Pin Deck",
      payloadJson: payloadOnePin,
      payloadBytes: new TextEncoder().encode(payloadOnePin).byteLength,
      ipHash: "teacher_ip",
      nowMs: t0 + 2_000,
    });
    expect(unauthorizedFork.forked).toBe(true);
    expect((await stub.getDeckWithThreads(created.deckId))!.threads).toHaveLength(200);

    // Authorized update with valid editToken removes pin-2 and atomically deletes its 150 orphan threads
    const prunedUpdate = await stub.saveDeck({
      requestedDeckId: created.deckId,
      editToken: created.editToken,
      slug: "jwst-optics",
      title: "One Pin Deck",
      payloadJson: payloadOnePin,
      payloadBytes: new TextEncoder().encode(payloadOnePin).byteLength,
      ipHash: "teacher_ip",
      nowMs: t0 + 3_000,
    });
    expect(prunedUpdate.forked).toBe(false);
    expect(prunedUpdate.deckId).toBe(created.deckId);
    expect(prunedUpdate.threadCount).toBe(50);

    const afterPrune = await stub.getDeckWithThreads(created.deckId);
    expect(afterPrune).not.toBeNull();
    expect(afterPrune!.threads).toHaveLength(50);
    expect(afterPrune!.threads.every((t) => t.pinId === "pin-1")).toBe(true);

    // Reclaimed capacity allows appending new threads on pin-1
    const appendedAfterPrune = await stub.appendPinThread({
      deckId: created.deckId,
      pinId: "pin-1",
      authorRole: "deaf_signer",
      authorLabel: "Student",
      language: "en",
      bodyText: "Capacity reclaimed!",
      sourceModality: "slr_live",
      slgSigned: false,
      nowMs: t0 + 4_000,
    });
    expect(appendedAfterPrune.ok).toBe(true);
    if (appendedAfterPrune.ok) {
      expect(appendedAfterPrune.deckThreadCount).toBe(51);
    }
  });

  it("upgrades legacy v1.1 decks and deck_rate_limits DO SQLite schemas idempotently without data loss", async () => {
    const stub = getGuardStub("v12-idempotent-column-upgrade");
    const t0 = Date.parse("2027-01-03T12:00:10Z");
    const windowMin = Math.floor(t0 / 60_000);
    const legacyPayload = makeDeckPayloadJson(["pin-1"], "Legacy v1.1 Deck");
    const legacyBytes = new TextEncoder().encode(legacyPayload).byteLength;

    const upgradeReport = await runInDurableObject(
      stub,
      async (instance: BudgetGuardDO, state) => {
        // Simulate an existing live v1.1 DO SQLite state before v1.2 migration
        state.storage.sql.exec("PRAGMA foreign_keys = OFF;");
        state.storage.sql.exec("DROP TABLE IF EXISTS pin_threads;");
        state.storage.sql.exec("DROP TABLE IF EXISTS decks;");
        state.storage.sql.exec("DROP TABLE IF EXISTS deck_rate_limits;");
        state.storage.sql.exec(`
          CREATE TABLE decks (
            deck_id           TEXT PRIMARY KEY,
            slug              TEXT NOT NULL,
            title             TEXT NOT NULL,
            payload_json      TEXT NOT NULL,
            payload_bytes     INTEGER NOT NULL,
            creator_ip_hash   TEXT NOT NULL,
            created_at_ms     INTEGER NOT NULL,
            updated_at_ms     INTEGER NOT NULL
          );
          CREATE TABLE pin_threads (
            thread_id         TEXT PRIMARY KEY,
            deck_id           TEXT NOT NULL,
            pin_id            TEXT NOT NULL,
            author_role       TEXT NOT NULL CHECK (author_role IN ('deaf_signer', 'hearing_partner', 'curator')),
            author_label      TEXT NOT NULL,
            language          TEXT NOT NULL DEFAULT 'en',
            body_text         TEXT NOT NULL,
            asl_gloss_hint    TEXT,
            source_modality   TEXT NOT NULL CHECK (source_modality IN ('slr_live', 'slr_gaze', 'asr_voice', 'typed_reply', 'curated')),
            slg_signed        INTEGER NOT NULL DEFAULT 0,
            created_at_ms     INTEGER NOT NULL,
            FOREIGN KEY (deck_id) REFERENCES decks(deck_id) ON DELETE CASCADE
          );
          CREATE TABLE deck_rate_limits (
            ip_hash           TEXT PRIMARY KEY,
            window_min        INTEGER NOT NULL,
            write_count       INTEGER NOT NULL DEFAULT 0,
            read_count        INTEGER NOT NULL DEFAULT 0
          );
        `);

        state.storage.sql.exec(
          `INSERT INTO decks (deck_id, slug, title, payload_json, payload_bytes, creator_ip_hash, created_at_ms, updated_at_ms)
           VALUES ('deck_legacy00001', 'jwst-optics', 'Legacy v1.1 Deck', ?, ?, 'legacy_ip', ?, ?)`,
          legacyPayload,
          legacyBytes,
          t0 - 10_000,
          t0 - 5_000,
        );
        state.storage.sql.exec(
          `INSERT INTO pin_threads (thread_id, deck_id, pin_id, author_role, author_label, language, body_text, asl_gloss_hint, source_modality, slg_signed, created_at_ms)
           VALUES ('thr_legacy00001', 'deck_legacy00001', 'pin-1', 'curator', 'Curator', 'en', 'Preserved note', NULL, 'curated', 0, ?)`,
          t0 - 4_000,
        );
        state.storage.sql.exec(
          `INSERT INTO deck_rate_limits (ip_hash, window_min, write_count, read_count)
           VALUES ('legacy_ip', ?, 4, 7)`,
          windowMin,
        );

        // Run idempotent schema migration TWICE — must succeed without duplicate-column errors
        instance.ensureDeckSchema();
        instance.ensureDeckSchema();

        const deckCols = state.storage.sql
          .exec<{ name: string }>("PRAGMA table_info(decks)")
          .toArray()
          .map((c) => c.name);
        const rateCols = state.storage.sql
          .exec<{ name: string }>("PRAGMA table_info(deck_rate_limits)")
          .toArray()
          .map((c) => c.name);
        const legacyHash = state.storage.sql
          .exec<{ edit_token_hash: string | null }>(
            "SELECT edit_token_hash FROM decks WHERE deck_id = 'deck_legacy00001'",
          )
          .toArray()[0]?.edit_token_hash;
        return { deckCols, rateCols, legacyHash };
      },
    );

    expect(upgradeReport.deckCols).toContain("edit_token_hash");
    expect(upgradeReport.rateCols).toContain("deck_write_count");
    expect(upgradeReport.rateCols).toContain("thread_write_count");
    expect(upgradeReport.legacyHash).toBeNull();

    // Legacy deck and child thread remain 100% intact
    const preserved = await stub.getDeckWithThreads("deck_legacy00001");
    expect(preserved).not.toBeNull();
    expect(preserved!.title).toBe("Legacy v1.1 Deck");
    expect(preserved!.threads).toHaveLength(1);
    expect(preserved!.threads[0]?.bodyText).toBe("Preserved note");

    // Attempting to save over a legacy NULL-hash deck (even from same IP) cleanly forks
    const legacyFork = await stub.saveDeck({
      requestedDeckId: "deck_legacy00001",
      slug: "jwst-optics",
      title: "Upgraded Fork",
      payloadJson: makeDeckPayloadJson(["pin-1"], "Upgraded Fork"),
      payloadBytes: legacyBytes,
      ipHash: "legacy_ip",
      nowMs: t0 + 1_000,
    });
    expect(legacyFork.forked).toBe(true);
    expect(legacyFork.deckId).not.toBe("deck_legacy00001");
    expect(legacyFork.editToken).toMatch(/^edt_[a-f0-9]{64}$/);

    // Upgraded deck_rate_limits preserves carried-over deck_write_count and tracks thread_write_count separately
    const deckWriteRpm = await stub.checkDeckRpm({
      ipHash: "legacy_ip",
      kind: "deck_write",
      limit: 15,
      nowMs: t0 + 2_000,
    });
    expect(deckWriteRpm.ok).toBe(true);
    expect(deckWriteRpm.count).toBe(5);

    const threadWriteRpm = await stub.checkDeckRpm({
      ipHash: "legacy_ip",
      kind: "thread_write",
      limit: 20,
      nowMs: t0 + 2_100,
    });
    expect(threadWriteRpm.ok).toBe(true);
    expect(threadWriteRpm.count).toBe(1);
  });
});
