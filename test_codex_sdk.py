"""Test the official Codex Python SDK against the local oMLX endpoint."""
import signal
import sys
from pathlib import Path

from openai_codex import ApprovalMode, Codex, CodexConfig, Sandbox

MODEL = "Qwen4-35B-A3B-oQ6e-mtp"
PROVIDER = "local"  # defined in ~/.codex/config.toml -> http://localhost:9000/v1, wire_api=responses

# Hard 170s watchdog so we can never hang forever.
signal.alarm(170)

config = CodexConfig(cwd=str(Path(__file__).resolve().parent))

with Codex(config) as codex:
    thread = codex.thread_start(
        model=MODEL,
        model_provider=PROVIDER,
        sandbox=Sandbox.full_access,
        approval_mode=ApprovalMode.deny_all,  # maps to approval_policy=never
    )
    print(f"thread_id: {thread.id}")

    print("\n--- TURN 1: plain reply ---")
    r1 = thread.run("Reply with exactly: PONG")
    print(f"status: {r1.status}")
    print(f"final_response: {r1.final_response!r}")

    print("\n--- TURN 2: tool access proof ---")
    r2 = thread.run(
        "Use your shell tool to run: echo CODEX_SDK_LOCAL_ACCESS_OK, "
        "and tell me the output"
    )
    print(f"status: {r2.status}")
    print(f"final_response: {r2.final_response!r}")
    if r2.error:
        print(f"error: {r2.error}")
        sys.exit(1)

    ok = r2.final_response and "CODEX_SDK_LOCAL_ACCESS_OK" in r2.final_response
    print(f"\nLOCAL_ACCESS_VIA_SDK: {'OK' if ok else 'FAILED'}")
    sys.exit(0 if ok else 1)
