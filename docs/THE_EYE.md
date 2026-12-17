# The Eye coaching

The Eye works with the standard MediaPipe backend and no hosted key. Rule-based guidance is the default. Reports and chat run only on explicit actions. The latest saved workout is initially selected if available. Chat keeps six turns on screen and sends at most two preceding questions to the KineticEye backend. Chat and hosted consent reset on a profile switch or when leaving The Eye.

The curated knowledge base ranks four candidate cues using exercise, local question matching, measured observation codes and recurring observations. A configured Gemini or Groq provider can select two distinct cue IDs. The backend validates the structured output and renders the vetted guidance. It independently renders counts, tracking coverage, provisional scores, timing and comparisons. Safety and off-topic responses stay on the deterministic path. There are no search tools, grounding, uploaded files or provider prose in the hosted path.

## Google model and project verification

The preferred model is `gemini-3.5-flash-lite`. The Windows metadata GET returned that model and listed `generateContent`. It verified the credential used for that GET. The application makes a separate `POST /v1beta/models/{model}:generateContent` with `x-goog-api-key`. It sends a text `systemInstruction`, one candidate, `maxOutputTokens`, and `thinkingConfig.thinkingLevel` using the SDK enum spelling `MINIMAL`. The cookbook documents minimal thinking for Flash-Lite and also uses lowercase examples. Casing alone has not been shown to cause the Windows failure. The REST schema supports `responseMimeType: application/json` with `responseJsonSchema` using string enums, required properties and `additionalProperties: false`. The prompt and the schema both require exactly two distinct supplied IDs. [Google Generate Content cookbook](https://github.com/google-gemini/cookbook/blob/6f2a1942ed3abebb33f8cb74824c38646af01575/quickstarts/Get_started_Generate_Content.ipynb) · [REST definition](https://github.com/googleapis/googleapis/blob/b958589b4265234f5052c120077ca729f9e372e7/google/ai/generativelanguage/v1beta/generative_service.proto) · [SDK enum and response types](https://github.com/googleapis/python-genai/blob/ea7aaf659be334c2754b8faecf1836690e8cadfc/google/genai/types.py)

Google documents `thought`, `thoughtSignature` and `partMetadata` alongside text on response parts. The previous adapter required exactly one part with only a `text` field. A valid signed response could therefore trigger fallback. The adapter now joins visible text parts, ignores thought content and documented metadata, and rejects tool or media parts. It still requires a single candidate with finish reason `STOP`, valid cue JSON, exactly the two required fields, and distinct allowlisted IDs. The signed-response defect is reproduced in tests. The exact Windows generation failure remains undetermined until a sanitized hosted attempt supplies evidence. [REST content parts](https://github.com/googleapis/googleapis/blob/b958589b4265234f5052c120077ca729f9e372e7/google/ai/generativelanguage/v1beta/content.proto) · [SDK response text handling](https://github.com/googleapis/python-genai/blob/ea7aaf659be334c2754b8faecf1836690e8cadfc/google/genai/types.py)

Google's public Gemini pages returned HTTP 403 from Cloud. In [Google AI Studio](https://aistudio.google.com/), select a project without paid billing. Check the exact model ID, current regional free-tier eligibility and the project's active model quotas before generating an API key. Set the confirmation flag only after that check. Zero-budget use depends on the project's billing configuration and model eligibility. The flag records operator confirmation and does not inspect the Google account. If the preferred model is unavailable on the free project, leave Gemini off or independently verify the alternative before selecting it. There is no automatic model or paid-provider fallback. [Models](https://ai.google.dev/gemini-api/docs/models) · [Pricing](https://ai.google.dev/gemini-api/docs/pricing) · [Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)

## Privacy and consent

The user's question, up to two prior questions and bounded workout telemetry are processed by the configured KineticEye backend. The hosted provider sees only exercise and form categories, recurring observation codes, coarse tracking and session status, selected training preferences and a curated cue list. It receives no free text, history rows, exact workout measurements, raw video, images, audio, landmarks, time series or profile identifiers. Even minimized summaries may be sensitive. Google's unpaid-services terms may permit submitted content and responses to be used to improve products and reviewed by humans, subject to regional and applicable terms. Review the terms before opting in. [Google data-use terms](https://ai.google.dev/gemini-api/terms)

Consent is unchecked by default, scoped to the current profile and provider and held only in memory. Turning it off cancels an active browser request and prevents new hosted actions. Disconnect cancels an active server-side provider call and frees the slot; it cannot recall data already sent or reverse a provider's processing. The backend also checks the origin against the allowed list. An origin is not authentication.

## Local activation after separate smoke-test authorization

Use the corresponding block from the **KineticEye checkout root**. Start the frontend in a separate terminal using the existing startup commands. Obtain the key in AI Studio for the verified free-only project. On Windows, copy only the key immediately before running the block. The block checks for whitespace or control characters, clears the clipboard after loading, and removes the environment binding when the backend exits. [Frontend startup](PHYSICAL_ACCEPTANCE.md#start-chrome-acceptance)

**Windows PowerShell**

```powershell
Set-Location 'D:\Desktop\KineticEye-Competition'
$python = 'D:\Desktop\KineticEye-Phase-2\.venv\Scripts\python.exe'
# Use the isolated stable interpreter instead if you selected it during acceptance setup.
try {
  $env:KINETICEYE_AI_ENABLED = 'true'
  $env:KINETICEYE_EYE_PROVIDER = 'gemini'
  $env:KINETICEYE_GEMINI_MODEL = 'gemini-3.5-flash-lite'
  $env:KINETICEYE_GEMINI_FREE_TIER_CONFIRMED = 'true'
  $env:KINETICEYE_AI_DAILY_REQUESTS = '1' # One hosted attempt for this smoke process.
  $env:KINETICEYE_COACH_PROVIDER = 'off'
  $env:KINETICEYE_POSE_ENGINE = 'mediapipe'
  $env:KINETICEYE_ALLOWED_ORIGINS = 'http://127.0.0.1:5173,http://localhost:5173'
  $geminiKey = Get-Clipboard -Raw -ErrorAction Stop
  if (!$geminiKey -or $geminiKey -cmatch '[^\x21-\x7E]') { throw 'Copy only the key from AI Studio and retry.' }
  $env:GEMINI_API_KEY = $geminiKey
  Set-Clipboard -Value ' ' -ErrorAction Stop
  Remove-Variable geminiKey
  & $python -m uvicorn --app-dir person2/src api_server:app --host 127.0.0.1 --port 8000 --workers 1 --ws-max-size 2097152 --ws-max-queue 4
} finally {
  Remove-Item Env:GEMINI_API_KEY, Env:KINETICEYE_AI_ENABLED, Env:KINETICEYE_EYE_PROVIDER,
    Env:KINETICEYE_GEMINI_MODEL, Env:KINETICEYE_GEMINI_FREE_TIER_CONFIRMED,
    Env:KINETICEYE_AI_DAILY_REQUESTS -ErrorAction SilentlyContinue
  Remove-Variable geminiKey -ErrorAction SilentlyContinue
}
```

**macOS Terminal (zsh)**

```zsh
(
  cd person2/src || exit 1
  printf 'Gemini API key: '
  IFS= read -rs GEMINI_API_KEY || exit 1
  printf '\n'
  export GEMINI_API_KEY
  export KINETICEYE_AI_ENABLED=true KINETICEYE_EYE_PROVIDER=gemini
  export KINETICEYE_GEMINI_MODEL=gemini-3.5-flash-lite KINETICEYE_GEMINI_FREE_TIER_CONFIRMED=true
  export KINETICEYE_COACH_PROVIDER=off KINETICEYE_AI_DAILY_REQUESTS=1
  export KINETICEYE_ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173
  python -m uvicorn api_server:app --host 127.0.0.1 --port 8000 --ws-max-size 2097152 --ws-max-queue 4
)
```

The key belongs in the backend process environment. Avoid key values in files committed to Git, shell arguments, terminal history, chat or frontend settings. To deactivate, restart the backend with `KINETICEYE_AI_ENABLED=false` and `KINETICEYE_EYE_PROVIDER=off`. `KINETICEYE_COACH_PROVIDER` controls the separate recorded analysis coaching feature. For explicitly configured legacy Groq installs, omitting `KINETICEYE_EYE_PROVIDER` preserves Groq selection when the AI flag is enabled and the existing Groq credentials and model are valid. Prefer explicit `groq` for new Groq setups.

## Limits, fallback and future hosting

| Application limit per process | Gemini 3.5 Flash-Lite | Gemini 3.8 Flash / 3.1 Flash-Lite |
| --- | ---: | ---: |
| `KINETICEYE_AI_REQUESTS_PER_MINUTE` | 10 | 5 |
| `KINETICEYE_AI_TOKENS_PER_MINUTE` (estimated rolling total) | 30,000 | 120,000 |
| `KINETICEYE_AI_DAILY_REQUESTS` (UTC day) | 400 | 20 |
| `KINETICEYE_AI_DAILY_TOKENS` (estimated UTC-day total) | 5,000,000 | 120,000 |
| `KINETICEYE_AI_OUTPUT_TOKENS` (default) | 1,024 | 384 |
| Concurrent hosted calls | 1 | 1 |

Google AI Studio showed this project's Flash-Lite quota as 15 RPM, 250,000 TPM and 500 RPD, and 3.8 Flash as 5 RPM, 250,000 TPM and 20 RPD. Check the active project and model before use. For a single smoke run, use a fresh single-worker backend with the daily attempt cap of 1 shown above. Keep that process running throughout the comparison. Ordinary activation uses the model's defaults when budget overrides are unset. The timeout defaults to eight seconds. The coaching request, provider envelope and provider response are capped at 24,000, 8,192 and 32,000 bytes respectively. Successful plans cache for two minutes and failed attempts for one minute.

Provider attempts reserve the input byte estimate plus overhead and the output ceiling, including on failure. Limits reset on restart and are neither Google quotas nor a billing cap. Adjust only after checking project quotas. HTTP 429 sets a 60-second application cooldown with no retry. If the console shows daily exhaustion, wait for the provider quota to reset. Missing configuration, unavailable network, timeouts, authentication errors, unknown model IDs and invalid provider output fall back to rule-based guidance. Quota, busy and unavailable states are shown when applicable.

For any separately approved Render configuration, use backend secret variables and the documented origin allowlist. Keep the provider off for the current public service. Resolve the [release risks](RELEASE_CANDIDATE.md) and review access controls, service-level quotas and restart behavior before considering hosted activation.

## Standalone Windows diagnostic

Run this first after the reviewed diagnostic files are in your Windows checkout. Verify the key belongs to the Free-tier project and paid billing is off. The script makes one fictional request using the same production adapter, model, output schema, and eight-second deadline. It requires no running backend or frontend, sends no workout or personal data, and makes no automatic retry. Use a fresh interactive PowerShell terminal and type the key at the hidden Python prompt.

```powershell
Set-Location 'D:\Desktop\KineticEye-Competition'
$python = 'D:\Desktop\KineticEye-Phase-2\.venv\Scripts\python.exe'
Remove-Item Env:GEMINI_API_KEY -ErrorAction SilentlyContinue
& $python tools/gemini_diagnostic.py --confirm-free-tier
```

If your terminal introduces control characters when pasting into a hidden prompt, copy just the key from AI Studio and use the following block instead. Use one invocation per diagnostic attempt.

```powershell
Set-Location 'D:\Desktop\KineticEye-Competition'
$python = 'D:\Desktop\KineticEye-Phase-2\.venv\Scripts\python.exe'
try {
  $geminiKey = Get-Clipboard -Raw -ErrorAction Stop
  if (!$geminiKey -or $geminiKey -cmatch '[^\x21-\x7E]') { throw 'Copy only the key from AI Studio and retry.' }
  $env:GEMINI_API_KEY = $geminiKey
  Set-Clipboard -Value ' ' -ErrorAction Stop
  Remove-Variable geminiKey
  & $python tools/gemini_diagnostic.py --confirm-free-tier
} finally {
  Remove-Item Env:GEMINI_API_KEY -ErrorAction SilentlyContinue
  Remove-Variable geminiKey -ErrorAction SilentlyContinue
}
```

The script and Uvicorn terminal use the same sanitized result. An outbound attempt records duration, HTTP status when known, the allowlisted model and finish labels, and counts of text, thought and signature parts. Configuration and request gates emit result codes without upstream fields. The logs omit keys, request headers, URLs, payloads, provider content and exception messages.

| Result | Meaning and next check |
| --- | --- |
| `assisted` with HTTP 200 | The adapter validated two distinct allowlisted cues. Proceed to a separate browser smoke with the same interpreter and key-loading method. |
| `invalid_credential_configuration`, `free_tier_unconfirmed`, `invalid_application_limits`, `unsupported_model` | Local startup rejected the settings before sending anything. Check the key handling, confirmation flag, model ID or configured ceilings as indicated. |
| `authentication_rejected` with 401 or typed 400 | Google rejected authentication. Confirm which key the diagnostic or backend process received. |
| `bad_request` with 400 | Google rejected the request. The sanitized log cannot identify the exact field from that status alone. Share the result code and status only. |
| `permission_rejected` with 403, or `model_or_endpoint_not_found` with 404 | Check key restrictions, project access, region, exact model and endpoint. A 404 alone cannot distinguish availability from a route mismatch. |
| `upstream_rate_limited` with 429, or `upstream_server_error` with 5xx | Check free quota or provider availability. Dashboard data may lag. The app falls back. It reserves the budget for the attempt and cools down after 429. |
| `dns_error`, `connection_error`, `tls_error`, `timeout`, `cancelled` | Check DNS, routing, certificate trust, the total deadline or browser disconnect as indicated. When no HTTP headers arrived, the status is `-`. A read timeout after the headers can show HTTP 200. |
| `invalid_response_json`, `invalid_response_encoding`, `unexpected_candidate_structure`, `response_too_large` | The HTTP response failed transport decoding or the expected response envelope. The log shows status and safe shape counts where known. |
| `unexpected_finish_reason`, `invalid_cue_json`, `structured_output_invalid`, `invalid_cue_selection` | The model did not finish normally or its output failed JSON, shape, distinctness or cue allowlist checks. `MAX_TOKENS` indicates truncation. |
| `origin_rejected`, `consent_missing`, `consent_provider_mismatch`, `envelope_too_large` | The browser request did not pass the hosted gates. Confirm the exact local frontend URL and current consent. No hosted call was sent. |
| `application_budget_rejected`, `provider_busy`, `upstream_cooldown`, `cached_fallback` | The app skipped an outbound attempt due to a local guard or reused a recent fallback. Find the earlier outbound attempt before diagnosing a fresh Google failure. |
| `unexpected_provider_error` or `unexpected_http_status` | Capture the sanitized result and HTTP status if present. The fallback still serves local guidance. |

`/eye/status` checks only local configuration. Add `?details=true` for a sanitized reason or the most recent provider attempt on this backend process. Neither status check contacts Gemini. The result may reflect another session or an earlier attempt. Each answer identifies its own source. After a credential rejection correct the backend configuration, restart it and reopen The Eye. The browser sends consent and the selected workout context to `/eye/coach`, which validates it, checks the origin, and sends only bounded categories and curated cues to Gemini. A provider failure can therefore still yield local HTTP 200 and a rule-based report. A successful TCP port test does not cover TLS or an authenticated POST. PowerShell metadata tests and Python can also use different proxies or certificate roots. HTTPX retains TLS verification and `trust_env=False`, so it bypasses environment proxy and certificate overrides and uses its default trust bundle. The backend applies its existing eight-second default total deadline alongside HTTPX phase timeouts, reads the response in bounded chunks, and cancels the request on browser disconnect. No timeout or proxy settings were changed. [HTTPX timeouts](https://www.python-httpx.org/advanced/timeouts/) · [HTTPX environment variables](https://www.python-httpx.org/environment_variables/) · [HTTPX TLS verification](https://www.python-httpx.org/advanced/ssl/)

## Acceptance

Run `python -m pytest person2/src/test_the_eye.py person2/src/test_eye_gemini.py` from the checkout root. The mocked coverage verifies provider selection, consent, minimization, structured responses, failure fallback and cancellation. After separate authorization, start the single-attempt backend above. On Windows verify local status with `Invoke-RestMethod http://127.0.0.1:8000/eye/status`. On macOS use `curl -fsS http://127.0.0.1:8000/eye/status`. This local check consumes no hosted quota. It should return `hostedAvailable: true` and `provider: gemini`.

1. In the browser, continue as Guest without personal history or preferences. Upload a short, locally generated blank MP4 in **Analyze video**, using MediaPipe and Push-up. Expect zero repetitions and no form score. A working synthetic clip can be created with `ffmpeg -f lavfi -i color=c=black:s=640x360:r=15 -t 2 -c:v libx264 -pix_fmt yuv420p kinetic-smoke.mp4`.
2. Open **The Eye**, select that recorded workout, leave the Google Gemini consent unchecked, and click **Generate report**. Record the displayed repetition count, duration, scoring availability and rule-based label.
3. Check **Allow Google Gemini to select guidance on my next coaching actions**. Click **Generate report** once. Expect **Gemini-assisted coaching**, vetted cited cues and the same measured facts. For the reported fixture the expected measurements are zero reps and 1.933 seconds. The backend should record `result=assisted` and HTTP 200. If the app falls back, capture the sanitized result line and stop the hosted portion. Check AI Studio model usage when it becomes available.
4. Uncheck consent and generate the report again. Expect rule-based guidance with the same measurements. Stop the backend. Never repeat the hosted step automatically or restart the smoke process to bypass its cap.

No live provider request was made during implementation.
