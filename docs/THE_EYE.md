# The Eye coaching

The Eye works with the standard MediaPipe backend and no hosted key. Rule-based guidance is the default. Reports and chat run only on explicit actions. The latest saved workout is initially selected if available. Chat keeps six turns on screen and sends at most two preceding questions to the KineticEye backend. Chat and hosted consent reset on a profile switch or when leaving The Eye.

The curated knowledge base ranks four candidate cues using exercise, local question matching, measured observation codes and recurring observations. A configured Gemini or Groq provider can select two distinct cue IDs. The backend validates the structured output and renders the vetted guidance. It independently renders counts, tracking coverage, provisional scores, timing and comparisons. Safety and off-topic responses stay on the deterministic path. There are no search tools, grounding, uploaded files or provider prose in the hosted path.

## Google model and project verification

Google's Python Gen AI SDK and cookbook list `gemini-3.8-flash` and `gemini-3.1-flash-lite`. The SDK demonstrates text generation with `gemini-3.8-flash` and the Gemini REST definition documents JSON structured output. The adapter uses asynchronous `POST /v1beta/models/{model}:generateContent` via the existing HTTP client, with an `x-goog-api-key` header. This task sent no live provider requests. Actual model entitlement and per-model schema acceptance remain to be checked with the team's project. [Google SDK](https://github.com/googleapis/python-genai/blob/ea7aaf659be334c2754b8faecf1836690e8cadfc/README.md) · [Google cookbook](https://github.com/google-gemini/cookbook/blob/6f2a1942ed3abebb33f8cb74824c38646af01575/quickstarts/Get_started.ipynb) · [REST definition](https://github.com/googleapis/googleapis/blob/master/google/ai/generativelanguage/v1beta/generative_service.proto)

Google's public Gemini pages returned HTTP 403 from Cloud. In [Google AI Studio](https://aistudio.google.com/), select a project without paid billing. Check the exact model ID, current regional free-tier eligibility and the project's active model quotas before generating an API key. Set the confirmation flag only after that check. Zero-budget use depends on the project's billing configuration and model eligibility. The flag records operator confirmation and does not inspect the Google account. If the preferred model is unavailable on the free project, leave Gemini off or independently verify the alternative before selecting it. There is no automatic model or paid-provider fallback. [Models](https://ai.google.dev/gemini-api/docs/models) · [Pricing](https://ai.google.dev/gemini-api/docs/pricing) · [Rate limits](https://ai.google.dev/gemini-api/docs/rate-limits)

## Privacy and consent

The user's question, up to two prior questions and bounded workout telemetry are processed by the configured KineticEye backend. The hosted provider sees only exercise and form categories, recurring observation codes, coarse tracking and session status, selected training preferences and a curated cue list. It receives no free text, history rows, exact workout measurements, raw video, images, audio, landmarks, time series or profile identifiers. Even minimized summaries may be sensitive. Google's unpaid-services terms may permit submitted content and responses to be used to improve products and reviewed by humans, subject to regional and applicable terms. Review the terms before opting in. [Google data-use terms](https://ai.google.dev/gemini-api/terms)

Consent is unchecked by default, scoped to the current profile and provider and held only in memory. Turning it off cancels an active browser request and prevents new hosted actions. Disconnect cancels an active server-side provider call and frees the slot; it cannot recall data already sent or reverse a provider's processing. The backend also checks the origin against the allowed list. An origin is not authentication.

## Local activation after separate smoke-test authorization

Use the corresponding block from the **KineticEye checkout root** with the existing Python environment active. If `python` is not the repository's Python interpreter, substitute the existing environment's executable. Start the frontend in a separate terminal using the [Windows or macOS frontend startup commands](PHYSICAL_ACCEPTANCE.md#start-chrome-acceptance). Create the key in AI Studio for the verified free-only project and enter it only at the masked backend prompt.

**Windows PowerShell**

```powershell
Push-Location person2/src
try {
  $env:KINETICEYE_AI_ENABLED = 'true'
  $env:KINETICEYE_EYE_PROVIDER = 'gemini'
  $env:KINETICEYE_GEMINI_MODEL = 'gemini-3.8-flash'
  $env:KINETICEYE_GEMINI_FREE_TIER_CONFIRMED = 'true'
  $env:KINETICEYE_COACH_PROVIDER = 'off'
  $env:KINETICEYE_ALLOWED_ORIGINS = 'http://127.0.0.1:5173,http://localhost:5173'
  $geminiKey = Read-Host 'Gemini API key' -AsSecureString
  $env:GEMINI_API_KEY = [System.Net.NetworkCredential]::new('', $geminiKey).Password
  python -m uvicorn api_server:app --host 127.0.0.1 --port 8000 --ws-max-size 2097152 --ws-max-queue 4
} finally {
  Remove-Item Env:GEMINI_API_KEY, Env:KINETICEYE_AI_ENABLED, Env:KINETICEYE_EYE_PROVIDER,
    Env:KINETICEYE_GEMINI_MODEL, Env:KINETICEYE_GEMINI_FREE_TIER_CONFIRMED -ErrorAction SilentlyContinue
  Remove-Variable geminiKey -ErrorAction SilentlyContinue
  Pop-Location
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
  export KINETICEYE_GEMINI_MODEL=gemini-3.8-flash KINETICEYE_GEMINI_FREE_TIER_CONFIRMED=true
  export KINETICEYE_COACH_PROVIDER=off
  export KINETICEYE_ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173
  python -m uvicorn api_server:app --host 127.0.0.1 --port 8000 --ws-max-size 2097152 --ws-max-queue 4
)
```

The key belongs in the backend process environment. Avoid key values in files committed to Git, shell arguments, terminal history, chat or frontend settings. To deactivate, restart the backend with `KINETICEYE_AI_ENABLED=false` and `KINETICEYE_EYE_PROVIDER=off`. `KINETICEYE_COACH_PROVIDER` controls the separate recorded analysis coaching feature. For explicitly configured legacy Groq installs, omitting `KINETICEYE_EYE_PROVIDER` preserves Groq selection when the AI flag is enabled and the existing Groq credentials and model are valid. Prefer explicit `groq` for new Groq setups.

## Limits, fallback and future hosting

| Limit | Default |
| --- | --- |
| `KINETICEYE_AI_REQUESTS_PER_MINUTE` | 5 per process |
| `KINETICEYE_AI_DAILY_REQUESTS` | 20 per process per UTC day |
| `KINETICEYE_AI_DAILY_TOKENS` | 120,000 estimated allowance per process per UTC day |
| `KINETICEYE_AI_OUTPUT_TOKENS` | 384 |
| `KINETICEYE_AI_TIMEOUT_SECONDS` | 8 seconds total provider wait |
| Input and response sizes | 24,000-byte coaching request, 8,192-byte provider envelope, 32,000-byte provider response |
| Concurrency and duplicates | One provider call at a time per process. Successful plans cached 2 minutes and failed attempts 1 minute. |

Provider attempts reserve the input byte estimate plus overhead and the output ceiling, including on failure. Limits reset on restart and are neither Google quotas nor a billing cap. Adjust only after checking project quotas. HTTP 429 sets a 60-second application cooldown with no retry. If the console shows daily exhaustion, wait for the provider quota to reset. Missing configuration, unavailable network, timeouts, authentication errors, unknown model IDs and invalid provider output fall back to rule-based guidance. Quota, busy and unavailable states are shown when applicable.

For any separately approved Render configuration, use backend secret variables and the documented origin allowlist. Keep the provider off for the current public service. Resolve the [release risks](RELEASE_CANDIDATE.md) and review access controls, service-level quotas and restart behavior before considering hosted activation.

## Acceptance

Run `python -m pytest person2/src/test_the_eye.py person2/src/test_eye_gemini.py` from the checkout root. The mocked coverage verifies provider selection, consent, minimization, structured responses, failure fallback and cancellation. After separate authorization, use a synthetic workout. Verify the deterministic path first, then check status, opt in and make one controlled coaching request. Verify the actual provider label, the exact model and structured output in that project, unchanged measured facts, and rule-based output after revoking consent. No live provider request was made during implementation.
