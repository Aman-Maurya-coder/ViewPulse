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


## Phase 2: Naive Cache-Aside (`p2_naiveCache`)

Tested with `autocannon -c 500 --latency --renderStatusCodes` against `POST /dev/mode` (`p2`), `POSTS_TTL = 5s`, and fail-open `ioredis` (`enableOfflineQueue: false`, `commandTimeout: 300ms`).

| Test Profile | Concurrency | Duration | Avg Req/Sec | p50 Latency | p97.5 Latency | p99 Latency | Max Latency | DB Hits | Cache Hits | Status Codes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Test A: Warm Cache (`/posts/1`)** | 500 | 3s | 880.00 | 473 ms | 1,128 ms | 1,283 ms | 1,292 ms | 1 | 3,140 | 2,640 `200` |
| **Test B: Cache Stampede (`/posts/1`, 5s TTL)** | 500 | 12s | 1,140.34 | 324 ms | 2,631 ms | 3,272 ms | 3,628 ms | 543 | 13,179 | 13,415 `200`, 269 `500` |
| **Test C: Cache Penetration (`/posts/99999999`)** | 500 | 10s | 568.50 | 711 ms | 1,678 ms | 1,812 ms | 1,923 ms | 6,185 | 0 | 5,685 `404` |

*\*In Test A, all `2,732` measured `autocannon` responses were `100%` cache hits (`0` errors). The `502` DB hits reflect `1` warm-up request plus `500` orphaned in-flight requests that hit the 5s TTL boundary during test teardown.*

### Proven Failure Modes
1. **Cache Stampede (181x Redundant DB Load):** Over 12 seconds with a 5s TTL, Postgres should have been queried **3 times**. Instead, concurrent expiry bursts triggered **543 `dbHits`**, **462 server-side `500` errors** (pool timeouts), a **0 req/s** throughput stall at the 1st/2.5th percentile, and a `p99` spike to **3,272 ms** (`Max: 3,628 ms`).
2. **Cache Penetration (100% Cache Bypass):** Nonexistent IDs (`/posts/99999999`) were never cached, resulting in **0 cache hits** and **6,185 `dbHits`**, cutting throughput in half (**568.5 req/s**) and doubling `p50` latency (**711 ms**).
3. **Fail-Open Resilience Verified:** Under heavy event-loop saturation, `33` `cacheErrors` (300 ms `commandTimeout`) cleanly fell back to Postgres instead of crashing the API.


## Phase 3: Singleflight Request Coalescing (`p3_singleflight`)

**Test Profile:** Cache Stampede (`GET /posts/1`, 500 concurrent connections, 12s duration, 5s Valkey TTL) via `.\bench.ps1 -Mode p3 -Test stampede`.

### Phase 2 vs. Phase 3 Comparison (Test B: Cache Stampede)

| Metric | Phase 2 (`p2_naiveCache`) | Phase 3 (`p3_singleflight`) | Delta |
| :--- | :--- | :--- | :--- |
| **DB Hits** | 543 | **4** | **-99.3% (135x fewer)** |
| **Coalesced Requests** | 0 | **687** | **99.4% of misses absorbed in RAM** |
| **Server `500` Errors** | 269 (client) / 462 (server) | **0** | **100% eliminated** |
| **Avg Throughput** | 1,140.34 req/s | **1,242.92 req/s** | **+9.0%** (peak: 1,999 req/s) |
| **Min Throughput (1%)** | 0 req/s (full stall) | **103 req/s** | **No stall** |
| **p50 Latency** | 324 ms | **307 ms** | **-5.2%** |
| **p97.5 Latency** | 2,631 ms | **1,224 ms** | **2.1x faster** |
| **p99 Latency** | 3,272 ms | **1,237 ms** | **2.6x faster** |
| **Max Latency** | 3,628 ms | **1,964 ms** | **1.8x faster** |

### Key Takeaways
- **Exact Accounting:** `4 dbHits + 687 coalesced = 691 cacheMisses` with `0` errors across 15,415 server requests (`14,915` client `200`s).
- **Fail-Open Coalescing:** Under 500c local event-loop saturation, `valkey.get()` hit `88` `cacheErrors` (timeouts) and failed open—Singleflight coalesced those fallbacks too, keeping Postgres at just `4` queries total.
- **Pool Protection:** Eliminated the `pg.Pool` timeout cliff (`connectionTimeoutMillis: 2000`) and the `0 req/s` stall completely.