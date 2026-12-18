# Release candidate decision

Use the latest approved publication SHA for `feat/competition-ai-integration` on both laptops. [Verify the candidate before testing](PHYSICAL_ACCEPTANCE.md). Public Render deployment remains on hold. [Competition review](https://github.com/Sufiyan-404/KineticEye/pull/2)

| Gate | Status | What closes it |
| --- | --- | --- |
| Physical release acceptance | Pending | Run the prioritized checklist, compare real counts against independent labels on both laptops, and rehearse the fresh, cached and offline flows. No positive-count accuracy numbers have been measured for this candidate. |
| Public availability risk | Open | Review the protobuf reachability and exposure for the actual deployment. Acknowledge residual risk before considering any public release. A compatible, verified detector and protobuf update is the durable resolution. |
| Render resource fit | Unverified | Confirm the service's instance type and resource limit, then test the intended image under those limits or in a separately authorized staging run. Observe container peak memory and CPU for cold start, repeated live and recorded sessions, simultaneous allowed work, and upload cancellation and retry. Look for reliable recovery and meaningful memory margin. |

[Physical acceptance and exact local startup commands](PHYSICAL_ACCEPTANCE.md)

## Protobuf availability advisory

Installed protobuf 4.25.9 is in the affected range for `PYSEC-2026-1805` / `CVE-2026-0994` / `GHSA-7gcm-g887-7qv7`. The Python `google.protobuf.json_format.ParseDict` recursion limit can be bypassed when handling nested `Any` messages. If an attacker can reach that conversion with controlled data, the documented effect is stack exhaustion and a `RecursionError`, with denial of service as the availability risk. GitHub classifies the package advisory as high severity. [GitHub-reviewed advisory](https://github.com/advisories/GHSA-7gcm-g887-7qv7)

The source review found no route passing user input to this converter. Live inference ingests JPEGs, recorded analysis ingests video, and coaching validates JSON through Pydantic. Request size, session and progress guards reduce ordinary load. They neither fix the converter nor prove dependency-level unreachability. CORS and WebSocket origin checks govern browser access and provide no authentication for direct clients. For the local rehearsal, keep both servers on loopback and hosted coaching off.

The advisory lists patched versions 5.29.6 and 6.33.5. The pinned MediaPipe 0.10.21 requires protobuf `>=4.25.3,<5`, and the detector uses the legacy `mp.solutions.pose` interface. Neither patched series is a compatible version bump. Keep the existing pins for acceptance and verify detector parity and wheel support on Windows, macOS and the Linux container before approving an upgrade. [Local profile and dependency notes](LOCAL_PROFILES.md)

## Render Free memory comparison

The prior Cloud run measured **513,068 KiB peak worker RSS (501.0 MiB)** and **439,572 KiB RSS after retry (429.3 MiB)**. The run used short synthetic clips and sequential live tests. Worker RSS excludes other container memory. The Cloud worker ran with four CPU cores of quota and a 16 GiB container limit. Those results leave concurrent performance, cold start on Render and long-run memory behavior unresolved. [Cloud audit measurements](ENGINEERING_AUDIT.md)

Render's public Free web service reference is **512 MB**. Direct reads of Render's site returned HTTP 403 from this Cloud workspace, so the current service assignment and enforcement units could not be independently verified. Against a 512 MiB binary ceiling, worker peak alone leaves **11.0 MiB (about 2%)**. Against a decimal 512 MB ceiling, it exceeds the limit by **13.4 MB**. Either comparison gives insufficient evidence for a public deployment recommendation. Treat the provider figure as a planning limit until the service's actual allocation is confirmed. [Render pricing](https://render.com/pricing) · [Render Free limitations](https://render.com/docs/free)

## Sync and verification

Synchronize application code on both laptops and restart both frontend and backend. No new package installs or lockfile changes are required on already configured machines. The frontend now sends bounded training preferences to The Eye, so pair it with the backend from the same revision. Chrome updates existing local workout storage in place. Do not clear site data to force the migration.

Checkpoint validation in Cloud passed 501 backend tests, 51 frontend tests, TypeScript, the production build, `pip check` and `git diff --check`. The existing Vite native-config warning remains deferred.
