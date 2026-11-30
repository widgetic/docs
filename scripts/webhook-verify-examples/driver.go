// Runs the Go example of docs/webhooks/verify-signatures.mdx against the cases of scripts/lib/webhookDocs/verifyExamples.js.
// Usage: go run . cases.json   (the example is widgetic/webhook.go, as the page prints it)
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"strings"
	"time"

	"example.com/webhookexample/widgetic"
)

type verifyCase struct {
	Name      string  `json:"name"`
	Expect    string  `json:"expect"`
	Now       int64   `json:"now"`
	ID        *string `json:"id"`
	Timestamp string  `json:"timestamp"`
	Signature *string `json:"signature"`
	Secret    string  `json:"secret"`
	RawBody   string  `json:"rawBody"`
}

// valueOrEmpty reads a header that may be missing: the example takes an empty string for a header the call does not have.
func valueOrEmpty(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func main() {
	casesBytes, err := os.ReadFile(os.Args[1])
	if err != nil {
		fmt.Println("cannot read the cases:", err)
		os.Exit(2)
	}
	var cases struct {
		Cases []verifyCase `json:"cases"`
	}
	if err := json.Unmarshal(casesBytes, &cases); err != nil {
		fmt.Println("cannot parse the cases:", err)
		os.Exit(2)
	}

	failureCount := 0
	for _, testCase := range cases.Cases {
		outcome := "ok"
		if err := widgetic.VerifyWebhook([]byte(testCase.RawBody), valueOrEmpty(testCase.ID), testCase.Timestamp, valueOrEmpty(testCase.Signature), testCase.Secret, time.Unix(testCase.Now, 0)); err != nil {
			outcome = err.Error()
		}

		passed := outcome == "ok"
		if testCase.Expect != "ok" {
			passed = outcome != "ok" && strings.Contains(outcome, testCase.Expect)
		}
		if passed {
			fmt.Println("PASS", testCase.Name)
		} else {
			failureCount++
			fmt.Printf("FAIL %s: expected %s, got %s\n", testCase.Name, testCase.Expect, outcome)
		}
	}
	if failureCount > 0 {
		os.Exit(1)
	}
}
