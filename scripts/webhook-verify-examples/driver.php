<?php

// Runs the PHP example of docs/webhooks/verify-signatures.mdx against the cases of scripts/lib/webhookDocs/verifyExamples.js.
// Usage: php driver.php cases.json   (next to verify_widgetic_webhook.php, which is the example as the page prints it)

declare(strict_types=1);

require __DIR__ . '/verify_widgetic_webhook.php';

$cases = json_decode((string) file_get_contents($argv[1]), true, 512, JSON_THROW_ON_ERROR)['cases'];
$failureCount = 0;

foreach ($cases as $case) {
    try {
        verifyWidgeticWebhook($case['rawBody'], $case['id'], $case['timestamp'], $case['signature'], $case['secret'], $case['now']);
        $outcome = 'ok';
    } catch (RuntimeException $error) {
        $outcome = $error->getMessage();
    }

    $expected = $case['expect'];
    $passed = $expected === 'ok' ? $outcome === 'ok' : ($outcome !== 'ok' && str_contains($outcome, $expected));
    if ($passed) {
        echo "PASS {$case['name']}\n";
    } else {
        $failureCount++;
        echo "FAIL {$case['name']}: expected {$expected}, got {$outcome}\n";
    }
}

exit($failureCount === 0 ? 0 : 1);
