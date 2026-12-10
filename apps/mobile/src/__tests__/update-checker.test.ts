import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { UnifiedWork, WorkId } from "@wattpad2017/shared";
import { UpstreamError } from "../api/errors";
import { defaultSleep } from "../db/downloadEngine";
import {
  detectNewChapters,
  runUpdateCheck,
  type UpdateCheckTarget,
} from "../db/updateChecker";

function makeWork(
  id: WorkId,
  source: "wattpad" | "ao3",
  chapterCount: number,
  status: UnifiedWork["status"] = "ongoing",
): UnifiedWork {
  const sourceId = id.split(":")[1] ?? "1";
  return {
    id,
    source,
    sourceId,
    title: `Work ${id}`,
    author: { name: "author", id: "author" },
    coverUrl: null,
    summary: "Summary",
    status,
    language: "English",
    stats: { reads: 10, votes: 5, parts: chapterCount },
    tags: { freeform: [] },
    chapters: Array.from({ length: chapterCount }, (_, idx) => ({
      id: `ch_${idx + 1}`,
      title: `Chapter ${idx + 1}`,
      index: idx,
    })),
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("detectNewChapters", () => {
  it("detects new chapters via knownChapterIds diff", () => {
    const target: UpdateCheckTarget = {
      workId: "ao3:10",
      source: "ao3",
      sourceId: "10",
      status: "ongoing",
      knownChapterIds: ["ch_1", "ch_2"],
      knownChapterCount: 2,
    };
    const latest = makeWork("ao3:10", "ao3", 3);
    assert.deepEqual(detectNewChapters(target, latest), [
      { id: "ch_3", title: "Chapter 3", index: 2 },
    ]);
  });

  it("avoids false notifications when search-blurb works populate chapters for the first time", () => {
    const blurbTarget: UpdateCheckTarget = {
      workId: "ao3:20",
      source: "ao3",
      sourceId: "20",
      status: "ongoing",
      knownChapterIds: [],
      knownChapterCount: 4,
    };

    assert.deepEqual(
      detectNewChapters(blurbTarget, makeWork("ao3:20", "ao3", 4)),
      [],
    );
    assert.deepEqual(
      detectNewChapters(blurbTarget, makeWork("ao3:20", "ao3", 5)),
      [{ id: "ch_5", title: "Chapter 5", index: 4 }],
    );

    const baselineTarget: UpdateCheckTarget = {
      workId: "wp:30",
      source: "wattpad",
      sourceId: "30",
      status: "ongoing",
      knownChapterIds: [],
      knownChapterCount: 0,
    };
    assert.deepEqual(
      detectNewChapters(baselineTarget, makeWork("wp:30", "wattpad", 3)),
      [],
    );
  });

  it("avoids falsely reporting chapter 1 when an AO3 single-chapter work gains chapter 2", () => {
    const singleTarget: UpdateCheckTarget = {
      workId: "ao3:40",
      source: "ao3",
      sourceId: "40",
      status: "ongoing",
      knownChapterIds: ["single"],
      knownChapterCount: 1,
    };
    const multiWork = makeWork("ao3:40", "ao3", 2);
    multiWork.chapters = [
      { id: "101", title: "Chapter 1", index: 0 },
      { id: "102", title: "Chapter 2", index: 1 },
    ];
    assert.deepEqual(detectNewChapters(singleTarget, multiWork), [
      { id: "102", title: "Chapter 2", index: 1 },
    ]);
  });
});

describe("runUpdateCheck", () => {
  it("checks works sequentially and handles clean abort during sleep", async () => {
    const controller = new AbortController();
    let active = 0;
    let maxActive = 0;
    const fetched: WorkId[] = [];

    const summary = await runUpdateCheck(
      {
        getTargets: async () => [
          {
            workId: "wp:1",
            source: "wattpad",
            sourceId: "1",
            status: "ongoing",
            knownChapterIds: ["ch_1"],
            knownChapterCount: 1,
          },
          {
            workId: "ao3:2",
            source: "ao3",
            sourceId: "2",
            status: "ongoing",
            knownChapterIds: ["ch_1"],
            knownChapterCount: 1,
          },
        ],
        fetchWork: async (target) => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          fetched.push(target.workId);
          await Promise.resolve();
          active -= 1;
          return makeWork(target.workId, target.source, 2);
        },
        onWorkChecked: async () => {},
        sleep: async (ms, signal) => {
          setTimeout(() => controller.abort(), 5);
          await defaultSleep(ms, signal);
        },
      },
      { ao3DelayMs: 500, signal: controller.signal },
    );

    assert.equal(maxActive, 1);
    assert.deepEqual(fetched, ["wp:1"]);
    assert.equal(summary.checked, 1);
    assert.equal(summary.aborted, true);
  });

  it("backs off on AO3 429/503 and skips remaining AO3 works when exhausted while finishing Wattpad works", async () => {
    const sleepCalls: number[] = [];
    const fetched: WorkId[] = [];
    const progressCalls: Array<[number, number]> = [];
    let ao3FirstAttempts = 0;

    const summary = await runUpdateCheck(
      {
        getTargets: async () => [
          {
            workId: "ao3:1",
            source: "ao3",
            sourceId: "1",
            status: "ongoing",
            knownChapterIds: ["ch_1"],
            knownChapterCount: 1,
          },
          {
            workId: "ao3:2",
            source: "ao3",
            sourceId: "2",
            status: "ongoing",
            knownChapterIds: ["ch_1"],
            knownChapterCount: 1,
          },
          {
            workId: "wp:3",
            source: "wattpad",
            sourceId: "3",
            status: "ongoing",
            knownChapterIds: ["ch_1"],
            knownChapterCount: 1,
          },
        ],
        fetchWork: async (target) => {
          fetched.push(target.workId);
          if (target.workId === "ao3:1") {
            ao3FirstAttempts += 1;
            throw new UpstreamError("Too many requests", 429, 2);
          }
          return makeWork(target.workId, target.source, 2);
        },
        onWorkChecked: async () => {},
        sleep: async (ms) => {
          sleepCalls.push(ms);
        },
      },
      {
        ao3DelayMs: 1200,
        wattpadDelayMs: 200,
        rateLimitBackoffMs: 1000,
        maxRateLimitRetries: 1,
        onProgress: (completed, total) => {
          progressCalls.push([completed, total]);
        },
      },
    );

    assert.equal(ao3FirstAttempts, 2);
    assert.deepEqual(fetched, ["ao3:1", "ao3:1", "wp:3"]);
    assert.equal(summary.rateLimited, true);
    assert.equal(summary.failed, 2);
    assert.equal(summary.checked, 1);
    assert.equal(summary.newChapterCount, 1);
    assert.deepEqual(progressCalls, [
      [1, 3],
      [2, 3],
      [3, 3],
    ]);
    // 2000ms Retry-After backoff for ao3:1, then 1200ms spacing before wp:3
    assert.deepEqual(sleepCalls, [2000, 1200]);
  });

  it("defaultSleep rejects immediately when signal is already aborted even for ms <= 0", async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(
      () => defaultSleep(0, controller.signal),
      /Download aborted/,
    );
  });
});
