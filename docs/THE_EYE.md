# The Eye coaching

The Eye works with the standard MediaPipe backend and no hosted key. It uses the selected saved workout or general guidance when no matching workout is selected. The report and chat only run on user actions. The latest saved workout is initially selected if available. Chat keeps six turns on screen, sends at most two preceding questions for follow-ups, and clears on profile changes or navigation. Browser storage is not authenticated proof of a workout.

The versioned exercise knowledge base has 21 entries covering push-ups, squats and general guidance. Retrieval ranks exercise-matched and general entries by measured observation codes, recurring observations and question keywords. It returns four candidates. Rule-based coaching uses up to two entries. Optional Groq coaching uses a strict JSON Schema to pick two distinct IDs from the candidate set. The server validates the IDs again, renders the vetted advice and calculates numeric comparisons itself. Provider prose, HTML and invented source identifiers never reach the UI. The safety and off-topic paths do not use the provider. No external search, files or tools are available to the coach.

Citations identify the ACE Exercise Library, the ACSM resistance training progression position stand and MedlinePlus Sports Injuries, plus KineticEye's own prototype rules. Technique is paraphrased. The content has not been professionally or clinically reviewed. Side-view range, tracking coverage, and provisional score trends cannot establish injury risk or physiological fatigue.

## Hosted processing

Rule-based coaching is the default. When Groq is configured, the UI requires an unchecked consent control to be explicitly enabled before it sends a coaching request with hosted permission. The application sends only the question, brief follow-up context, selected exercise and bounded validated workout metrics including up to five comparable history candidates. It converts known stored form observations to codes. It excludes footage, frames, landmarks, profile IDs, emails from profile data, and raw stored observation text. Enter fitness questions only. Pattern checks catch some personal or secret strings, but free-text questions can contain personal information. Turning consent off prevents new hosted actions. It cannot recall an already transmitted request.

The configured provider is Groq Chat Completions with `openai/gpt-oss-20b`. Groq's SDK source confirms the model ID, low reasoning effort, the completion token setting and strict JSON schema request format. The Cloud network denied the console documentation. Check the current model compatibility, your account's free-tier limits, and data-retention controls directly before transmitting real workout data.

- [Model documentation](https://console.groq.com/docs/model/openai/gpt-oss-20b)
- [Structured outputs](https://console.groq.com/docs/structured-outputs)
- [Rate limits](https://console.groq.com/docs/rate-limits)
- [Groq data controls](https://console.groq.com/docs/your-data)
- [Official Groq Python SDK](https://github.com/groq/groq-python/blob/main/src/groq/types/chat/completion_create_params.py)

## Local setup with a free-only Groq project

Verify Groq account billing is off and check privacy settings first. Launch the frontend as usual. Use the relevant backend command below only for an authorized local hosted test. Without a key, use the normal backend startup and the coach uses its deterministic path.

**Windows PowerShell** · open a terminal in your checkout root. Activate the existing Python environment if needed before running this block.

```powershell
Push-Location person2/src
try {
  $env:KINETICEYE_AI_ENABLED = "true"
  $env:KINETICEYE_AI_MODEL = "openai/gpt-oss-20b"
  $groqKey = Read-Host "Groq API key" -AsSecureString
  $env:GROQ_API_KEY = [System.Net.NetworkCredential]::new("", $groqKey).Password
  python -m uvicorn api_server:app --host 127.0.0.1 --port 8000
} finally {
  Remove-Item Env:GROQ_API_KEY, Env:KINETICEYE_AI_ENABLED, Env:KINETICEYE_AI_MODEL -ErrorAction SilentlyContinue
  Remove-Variable groqKey -ErrorAction SilentlyContinue
  Pop-Location
}
```

**macOS Terminal** · open a terminal in your checkout root. Activate the existing Python environment if needed before running this block.

```sh
(
  cd person2/src || exit 1
  printf 'Groq API key: '
  IFS= read -rs GROQ_API_KEY
  printf '\n'
  export GROQ_API_KEY
  export KINETICEYE_AI_ENABLED=true
  export KINETICEYE_AI_MODEL=openai/gpt-oss-20b
  python -m uvicorn api_server:app --host 127.0.0.1 --port 8000
)
```

The key lives in the backend process environment. Do not paste it into chat, a command argument, frontend files, or a `VITE_` variable. Test the deterministic path first. A real request requires you to opt in and submit a question or generate a report.

## Render variables for a separately authorized deployment

Set variables on the backend service under **Environment**. Keep `KINETICEYE_AI_ENABLED=false` on a public deployment until explicitly approved. Leave `GROQ_API_KEY` unset while hosted processing is off. For an approved hosted test, add the key as a backend secret and keep the model set to `openai/gpt-oss-20b`. Add only the authorized frontend origin to the existing API origin settings. Origin checking is not authentication. Do not enable billing or point the app at an account that permits paid overage.

| Settings | Default |
| --- | --- |
| `KINETICEYE_AI_ENABLED` | `false` |
| `GROQ_API_KEY` | unset |
| `KINETICEYE_AI_MODEL` | `openai/gpt-oss-20b` |
| `KINETICEYE_AI_TIMEOUT_SECONDS` | `8` |
| `KINETICEYE_AI_OUTPUT_TOKENS` | `384` |
| `KINETICEYE_AI_DAILY_REQUESTS` | `20` |
| `KINETICEYE_AI_DAILY_TOKENS` | `120000` estimated |
| `KINETICEYE_AI_REQUESTS_PER_MINUTE` | `5` |

The backend bounds request and response sizes, makes one provider request at a time per process, and caches a digest and bounded cue selection for two minutes to suppress duplicate requests. The per-minute limit is shared by the app process. Daily budget uses UTC and an input-size estimate plus full output allowance for each attempt. Provider timeouts and errors fall back without a retry. Zero request or token budgets and invalid settings leave hosted AI disabled. These process-local budgets reset on restarts and are not a guaranteed financial cap or an account-level limit.

## Acceptance

The curated evaluation dataset is in `person2/src/eye_data/evaluations.json`. It covers technique, no history, limited data, incompatible comparisons, safety, privacy, and provider error handling. Run `python -m pytest person2/src/test_the_eye.py` from the checkout root using the existing backend environment. Provider tests use mocked HTTP or a test provider. Hosted inference was not run.

When Chrome is available, check General coaching with no history and no key, then save a synthetic workout and generate a report. Check score and counts against history, ask a follow-up, clear chat, cancel a request, and switch demo profiles. Leave hosted AI off for this browser acceptance unless a separate hosted test is approved. A prerecorded synthetic workout can exercise the same report flow for the competition demo without a webcam or a Groq key.
