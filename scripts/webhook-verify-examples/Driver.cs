// Runs the C# example of docs/webhooks/verify-signatures.mdx against the cases of scripts/lib/webhookDocs/verifyExamples.js.
// Usage: dotnet run -- cases.json   (next to WidgeticWebhook.cs, which is the example as the page prints it)
using System.Text;
using System.Text.Json;

var casesDocument = JsonDocument.Parse(File.ReadAllText(args[0]));
var failureCount = 0;

foreach (var verifyCase in casesDocument.RootElement.GetProperty("cases").EnumerateArray())
{
    var name = verifyCase.GetProperty("name").GetString()!;
    var expected = verifyCase.GetProperty("expect").GetString()!;
    var now = DateTimeOffset.FromUnixTimeSeconds(verifyCase.GetProperty("now").GetInt64());
    // A header the call does not have is a null here, and the example has to treat it like an empty one
    var id = verifyCase.GetProperty("id").GetString();
    var signature = verifyCase.GetProperty("signature").GetString();
    var rawBody = Encoding.UTF8.GetBytes(verifyCase.GetProperty("rawBody").GetString()!);

    var outcome = "ok";
    try
    {
        WidgeticWebhook.Verify(rawBody, id!, verifyCase.GetProperty("timestamp").GetString()!, signature!, verifyCase.GetProperty("secret").GetString()!, now);
    }
    catch (UnauthorizedAccessException error)
    {
        outcome = error.Message;
    }

    var passed = expected == "ok" ? outcome == "ok" : outcome != "ok" && outcome.Contains(expected);
    if (passed)
    {
        Console.WriteLine($"PASS {name}");
    }
    else
    {
        failureCount++;
        Console.WriteLine($"FAIL {name}: expected {expected}, got {outcome}");
    }
}

return failureCount == 0 ? 0 : 1;
