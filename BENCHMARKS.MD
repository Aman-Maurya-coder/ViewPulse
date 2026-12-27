# Benchmarks — ViewPulse (Viral Post & View-Counter Engine)

## Test Environment
- **Host:** Windows 10, 8 GB RAM (WSL2 / Docker capped at 1 GB RAM)
- **Runtime:** Node.js (ESM) + Express + raw `pg` (`pg.Pool`, default 10 connections, `connectionTimeoutMillis: 2000`)
- **Database:** `postgres:17-alpine` (10,000 seeded posts)
- **Load Generator:** `autocannon` (`--latency --renderStatusCodes`, 10s duration)

---

## Phase 1: Naive Postgres Baseline (`p1_dbOnly.js`)
**Implementation:** Every `GET /posts/:id` executes a single atomic `UPDATE posts SET views = views + 1 WHERE id = $1 RETURNING ...` directly against PostgreSQL.

### Results

| Test Profile | Concurrency | Avg Req/Sec | p50 Latency | p97.5 Latency | p99 Latency | Max Latency | Status Codes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Hot Post (`/posts/1`)** | 100 | 476.4 | 182 ms | 475 ms | 571 ms | 668 ms | 4,764 `200` |
| **Hot Post (`/posts/1`)** | 500 | 366.9 | 1,333 ms | 1,988 ms | 2,033 ms | 2,224 ms | 3,666 `200`, 3 `500` |
| **Cold Post (`/posts/9999`) — Idle** | 1 | — | 76 ms | — | — | — | `200` |
| **Cold Post (`/posts/9999`) — Under Storm** | 1 (during 500c) | — | 1,370 ms | — | — | — | `200` |

### Key Takeaways
1. **Negative Scaling:** Increasing concurrency 5x (100 to 500) *reduced* throughput by **23%** (476.4 to 366.9 req/s) and increased `p50` latency **7.3x** (182 ms to 1,333 ms). Row-level write locking on `id = 1` serializes all readers single-file.
2. **Pool Timeout Cliff:** At 500 concurrent readers, `p99` hit **2,033 ms** and 3 requests failed with `500` as `pg.Pool`'s `connectionTimeoutMillis: 2000` tripped under queue saturation.
3. **18x Noisy-Neighbor Blast Radius:** A single read to an unrelated cold post (`/posts/9999`) jumped from **76 ms** (idle) to **1,370 ms** during the storm because all 10 pool connections were pinned waiting on Row #1's lock.