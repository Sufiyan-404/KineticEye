"""Send one fictional The Eye request using the production Gemini adapter."""

import argparse
import asyncio
import getpass
import logging
import os
from pathlib import Path
import sys
import warnings

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "person2" / "src"))

from eye_context import KB, SYSTEM_VERSION, retrieve
from eye_gemini import GEMINI_MODEL, GeminiFailure, GeminiProvider, valid_gemini_key


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm-free-tier", action="store_true", help="Confirm the key is free-tier and paid billing is off.")
    if not parser.parse_args().confirm_free_tier:
        parser.error("Verify your project is free-tier with paid billing off, then pass --confirm-free-tier.")

    logging.basicConfig(level=logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)

    key = os.getenv("GEMINI_API_KEY")
    if key is None:
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("error", getpass.GetPassWarning)
                key = getpass.getpass("Gemini API key (hidden): ")
        except (getpass.GetPassWarning, EOFError, KeyboardInterrupt):
            print("Diagnostic stopped before sending a request. Use an interactive PowerShell terminal.", file=sys.stderr)
            return 1
    if not valid_gemini_key(key):
        print("Gemini configuration result=invalid_credential_configuration. No request sent.", file=sys.stderr)
        return 1

    observations = {"camera"}
    candidates = retrieve("pushup", observations, "")
    envelope = {
        "policyVersion": SYSTEM_VERSION, "knowledgeVersion": KB["version"],
        "mode": "report", "exercise": "pushup", "observations": sorted(observations), "recurringObservations": [],
        "tracking": "limited", "sessionStatus": "completed",
        "limitations": ["Side-view 2D estimates. Current score is unavailable."],
        "candidateCues": [{key: entry[key] for key in ("id", "topic", "guidance", "limitation")}
                          for entry in candidates],
    }
    allowed = tuple(entry["id"] for entry in candidates)
    try:
        asyncio.run(GeminiProvider(key, GEMINI_MODEL, 8, 1024).select(envelope, allowed))
    except KeyboardInterrupt:
        print("Diagnostic cancelled. Check the result above before trying again.", file=sys.stderr)
        return 130
    except Exception:
        # The adapter reports only sanitized outcomes. Avoid default tracebacks or raw provider errors.
        print("Diagnostic did not validate a plan. See the sanitized result above.", file=sys.stderr)
        return 1
    print("Diagnostic passed. Two distinct allowlisted cues validated.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
