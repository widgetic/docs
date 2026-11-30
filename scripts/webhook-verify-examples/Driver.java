import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.Base64;

/**
 * Runs the Java example of docs/webhooks/verify-signatures.mdx against the cases of scripts/lib/webhookDocs/verifyExamples.js.
 * Usage: java Driver cases.tsv   (next to WidgeticWebhook.java, which is the example as the page prints it)
 *
 * Java has no JSON parser in its standard library, so the cases come as lines of tab-separated fields, each one in base64 (a dash is a
 * missing header): name, expect, now, id, timestamp, signature, secret, rawBody.
 */
public final class Driver {
    private static String decode(String field) {
        return field.equals("-") ? null : new String(Base64.getDecoder().decode(field), StandardCharsets.UTF_8);
    }

    public static void main(String[] arguments) throws Exception {
        int failureCount = 0;
        for (String line : Files.readAllLines(Paths.get(arguments[0]), StandardCharsets.UTF_8)) {
            if (line.isBlank()) {
                continue;
            }
            String[] fields = line.split("\t", -1);
            String name = decode(fields[0]);
            String expected = decode(fields[1]);
            long now = Long.parseLong(fields[2]);
            String id = decode(fields[3]);
            String timestamp = decode(fields[4]);
            String signature = decode(fields[5]);
            String secret = decode(fields[6]);
            byte[] rawBody = decode(fields[7]).getBytes(StandardCharsets.UTF_8);

            String outcome = "ok";
            try {
                WidgeticWebhook.verify(rawBody, id, timestamp, signature, secret, now);
            } catch (SecurityException error) {
                outcome = error.getMessage();
            }

            boolean passed = expected.equals("ok") ? outcome.equals("ok") : !outcome.equals("ok") && outcome.contains(expected);
            if (passed) {
                System.out.println("PASS " + name);
            } else {
                failureCount++;
                System.out.println("FAIL " + name + ": expected " + expected + ", got " + outcome);
            }
        }
        System.exit(failureCount == 0 ? 0 : 1);
    }
}
