---
title: "Routing baseline"
summary: "Measured Node discovery, static registration and warm dynamic install, plus Worker first, last and missed dispatch, for 10, 100 and 1,000 routes — with the exact conditions needed to reproduce each row."
tags:
  - benchmarks
  - performance
  - route-discovery
  - worker-dispatch
---

# Routing baseline

From the repository root: `npm ci && npm run build && npm run bench`.
This is a comparison point for future changes, not a CI threshold or a Cloudflare latency claim.

Windows x64 10.0.28000, Intel Core i5-14400, Node 24.23.0. One local run on an idle
machine; median of five measured rounds after one warmup per case. File creation,
compilation of the internal scanner, Worker construction and Request/Response
creation are outside the timers.

**Read this as an order of magnitude, not a score.** Re-running the same commit on a
busy machine varied by up to ~2.5× on the 1,000-route rows (discovery 4.9–9.7 ms,
Worker last match 28–47 µs), while the dispatch code was byte-identical. Compare
runs taken the same way on the same machine; a single sample is not a regression
or an improvement.

| Routes | Node discovery (ms) | Node static registration (ms) | Node warm dynamic install (ms) | Worker first (µs/request) | Worker last (µs/request) | Worker miss (µs/request) |
|---:|---:|---:|---:|---:|---:|---:|
| 10 | 0.41 | 0.02 | 0.79 | 1.27 | 1.20 | 1.01 |
| 100 | 1.15 | 0.21 | 2.04 | 0.83 | 3.12 | 2.90 |
| 1,000 | 4.20 | 2.06 | 24.03 | 1.17 | 25.93 | 20.66 |

- **Discovery** calls the project's scanner on real, flat directories of valid JS controllers.
  **Static registration** sorts and installs predeclared routes on a fresh no-op host, including
  registry bookkeeping. **Dynamic install** measures the public plugin end to end on a fresh host,
  with filesystem and imported modules warm. These are separate samples, not additive phases.
  Cold process startup, module evaluation on first import, and a particular host's cost are not measured.
- **Worker** calls the built router's public `fetch` 5,000 times per sample. Fixed-width literal
  paths make the first and last sorted positions unambiguous; misses use the same method and depth.
  A hit and a miss both return prebuilt responses. Timings include URL parsing, matching, dispatch
  and Promise overhead, but not network, JSON serialization or response-body I/O.
- The last match and miss cost more as the list grows; the first match does not traverse the rest.
  Measure your route mix and deployment runtime before changing the matcher. No trie or global cache was added.
