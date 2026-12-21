import java.nio.file.Files;
import java.nio.file.Path;
import org.friel.functions.FunctionKit;

/** Minimal v1 caller. Its only dependency is the public library. */
public final class Consumer {
  private static void require(String text, String expected) {
    if (!text.contains(expected)) throw new AssertionError(text);
  }

  public static void main(String[] args) throws Exception {
    String file = Files.readString(Path.of("examples/two-fees.json"));
    String inputs = Files.readString(Path.of("examples/inputs.json"));
    String definition = "{\"definition\":" + file + "}";
    String supply = "{\"definition\":" + file + ",\"inputs\":";
    require(FunctionKit.invoke("validateFunction", definition), "\"ok\":true");
    require(FunctionKit.invoke("generateRune", definition), "func F_Charge");
    String outcome = FunctionKit.invoke("runFunction", supply + inputs + "}");
    require(outcome, "\"status\":\"RESULT\"");
    require(outcome, "\"value\":\"24.0\"");
    String missing = FunctionKit.invoke("runFunction", supply + "{}}");
    require(missing, "\"status\":\"INPUT_ERROR\"");
    require(missing, "\"code\":\"REQUIRED-001\"");
    System.out.println("PASS external Java caller, 24 and missing input");
  }
}
