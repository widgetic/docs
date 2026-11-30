"""Runs the Python example of docs/webhooks/verify-signatures.mdx against the cases of scripts/lib/webhookDocs/verifyExamples.js.

Usage: python3 driver.py cases.json   (next to verify_widgetic_webhook.py, which is the example as the page prints it)
"""
import json
import sys

from verify_widgetic_webhook import verify_widgetic_webhook

with open(sys.argv[1], encoding="utf-8") as cases_file:
    cases = json.load(cases_file)["cases"]

failure_count = 0
for case in cases:
    try:
        verify_widgetic_webhook(
            case["rawBody"].encode("utf-8"),
            case["id"],
            case["timestamp"],
            case["signature"],
            case["secret"],
            case["now"],
        )
        outcome = "ok"
    except ValueError as error:
        outcome = str(error)

    expected = case["expect"]
    passed = outcome == "ok" if expected == "ok" else outcome != "ok" and expected in outcome
    if passed:
        print(f"PASS {case['name']}")
    else:
        failure_count += 1
        print(f"FAIL {case['name']}: expected {expected}, got {outcome}")

sys.exit(1 if failure_count else 0)
