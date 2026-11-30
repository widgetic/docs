// Runs the TypeScript example of docs/webhooks/verify-signatures.mdx against the cases of scripts/lib/webhookDocs/verifyExamples.js.
// Usage: node driver.ts cases.json   (next to verifyWidgeticWebhook.ts, which is the example as the page prints it)
import { readFileSync } from 'node:fs';
import { verifyWidgeticWebhook } from './verifyWidgeticWebhook.ts';

interface VerifyCase {
  name: string;
  expect: string;
  now: number;
  id: string | null;
  timestamp: string;
  signature: string | null;
  secret: string;
  rawBody: string;
}

const { cases } = JSON.parse(readFileSync(process.argv[2] ?? 'cases.json', 'utf8')) as { cases: VerifyCase[] };

let failureCount = 0;
for (const verifyCase of cases) {
  // The example takes the body as text or as bytes: a receiver has bytes, a test often has text. Both have to give one answer.
  for (const [bodyKind, body] of [['bytes', Buffer.from(verifyCase.rawBody, 'utf8')], ['text', verifyCase.rawBody]] as const) {
    let outcome = 'ok';
    try {
      verifyWidgeticWebhook(body, verifyCase.id ?? undefined, verifyCase.timestamp, verifyCase.signature ?? undefined, verifyCase.secret, verifyCase.now);
    } catch (error) {
      outcome = error instanceof Error ? error.message : String(error);
    }
    const passed = verifyCase.expect === 'ok' ? outcome === 'ok' : outcome !== 'ok' && outcome.includes(verifyCase.expect);
    if (passed) {
      console.log(`PASS ${verifyCase.name} (${bodyKind})`);
    } else {
      failureCount += 1;
      console.log(`FAIL ${verifyCase.name} (${bodyKind}): expected ${verifyCase.expect}, got ${outcome}`);
    }
  }
}
process.exit(failureCount === 0 ? 0 : 1);
