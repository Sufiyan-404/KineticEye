# Local profiles, personalization and privacy

## Local storage and recovery

New profiles have a random identifier. IndexedDB database `kineticeye-workouts` upgrades to version 2 by adding a `profiles` store. The existing `sessions` store and its keys are preserved. Profile records have schema version 1. The browser saves the selected profile identifier in localStorage so a reload can reopen the workspace.

The former demo email identifier remains compatible with its existing workout rows. The previous selection is recovered at startup if its history is still present. **Recover earlier local workout history** can find another existing history on the same site address. It hashes the earlier identifier in the browser without storing the email or sending it over the network. Recovery is a lookup, and each original key keeps its own history. Guest workouts stay under the guest key. A new profile starts empty.

Use **Settings → Privacy and local data** to export structured profile details and workouts, clear only the current history, or delete the current profile and its workouts after confirmation. Delete runs in one IndexedDB transaction. A late workout save cannot recreate a deleted profile in this app version. A running tab or separately exported file can still hold a copy. Exports are plain JSON and can include optional personal information. No import or cross-device synchronization is provided. Browser or site-data resets, private-mode teardown and changes of site origin can make data unavailable. Local profiles offer convenience on a shared browser without authenticated, encrypted account isolation.

## Fields and behavior

| Field | Where it is used |
| --- | --- |
| Display name | Workspace greeting and local profile selection |
| Height and weight | Optional self-reference in Settings and export. Stored in centimetres and kilograms. |
| Experience | Beginner setup and practice guidance, deterministic The Eye recommendations |
| Goals | Dashboard practice focus and exercise selection when relevant, deterministic The Eye recommendations |
| Available time | Adjustable practice time suggestion on Dashboard and The Eye |
| Voice preference | Initial live coaching setting if an on-device voice is available |
| Ghost Trainer preference | Initial live illustration setting, subject to the existing tracking and pose gates |
| Reduced motion | Reduces interface motion. The operating-system preference is also respected. |

The app collects no passwords, age, gender, photos or medical history. Personal fields do not influence thresholds or form scores. The Eye uses the selected exercise, recent comparable history, coded form observations and measurement limitations when available. It keeps missing measurements unavailable. The landing-page educational animations remain labeled samples. Competition demo outputs remain separate from personal workout history. Normal analysis screens show measured results.

## Processing and logs

An enabled preparation preview stays in the browser and makes no inference requests. Live workouts send sampled frames to the configured backend. Recorded analysis uploads the selected file. Local setup uses the backend running on the user's machine. Hosted setup sends frames or the selected recording to the remote backend. The recorded pipeline uses a temporary upload file and work directory, with best-effort cleanup on success, error or cancellation. An abrupt process stop may leave those files. Browser workout history stores structured measurements without the original footage.

The Eye sends the question, up to two recent questions, approved training preferences and bounded workout telemetry to the configured KineticEye backend. Requests exclude profile identifiers, names, body measurements, footage and raw landmarks. Keep personal details out of free-text questions. Rule-based coaching is the default. With explicit consent, a configured provider receives only exercise and form categories, limitations and selected training preferences. Free-text questions and exact measurements remain with the KineticEye backend. See [The Eye provider configuration](THE_EYE.md). No browser deletion changes past server access logs or other remote copies. Backend operational logs can contain request sizes, timings, and worker or local file errors.

## Open protobuf advisory

`PYSEC-2026-1805`, also `CVE-2026-0994` and `GHSA-7gcm-g887-7qv7`, affects the installed `protobuf==4.25.9`. The vulnerable functionality is the Python protobuf JSON conversion for nested Any data. Source review found no route that passes user data into that converter. Pose paths accept files and sampled images, and The Eye validates JSON through Pydantic. This review establishes no application entry point to the vulnerable operation. It does not prove that all dependency paths are unreachable.

The advisory lists 5.29.6 and 6.33.5 as patched. MediaPipe 0.10.21 declares `protobuf>=4.25.3,<5`. PyPI lists the current pinned MediaPipe wheels for Python 3.12 on Windows x64, macOS universal2/x64 and Linux x64 used by the Render deployment path. Neither patched version fits those dependency constraints on any target. The current runtime uses `mp.solutions.pose`, so changing the MediaPipe package requires checking this API and the target wheels. Keep the advisory open and retain input limits and documented network boundaries. Follow up with an isolated detector migration and exercise-count parity tests on Windows, macOS and Linux before changing the pins. The Vite native config warning remains deferred.
