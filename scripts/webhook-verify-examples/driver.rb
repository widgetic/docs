# Runs the Ruby example of docs/webhooks/verify-signatures.mdx against the cases of scripts/lib/webhookDocs/verifyExamples.js.
# Usage: ruby driver.rb cases.json   (next to widgetic_webhook.rb, which is the example as the page prints it)
require "json"
require_relative "widgetic_webhook"

# The cases file is UTF-8 JSON: read it as UTF-8 whatever the locale says (in an empty environment, `env -i`, Ruby reads US-ASCII and stops at the first accent)
cases = JSON.parse(File.read(ARGV.fetch(0), encoding: Encoding::UTF_8))["cases"]
failure_count = 0

cases.each do |test_case|
  # A body from a request is bytes, not text with an encoding: the example has to give the same answer for both
  raw_body = test_case["rawBody"].dup.force_encoding(Encoding::BINARY)
  outcome =
    begin
      WidgeticWebhook.verify!(raw_body, test_case["id"], test_case["timestamp"], test_case["signature"], test_case["secret"], now: test_case["now"])
      "ok"
    rescue WidgeticWebhook::InvalidWebhook => error
      error.message
    end

  expected = test_case["expect"]
  passed = expected == "ok" ? outcome == "ok" : outcome != "ok" && outcome.include?(expected)
  if passed
    puts "PASS #{test_case["name"]}"
  else
    failure_count += 1
    puts "FAIL #{test_case["name"]}: expected #{expected}, got #{outcome}"
  end
end

exit(failure_count.zero? ? 0 : 1)
