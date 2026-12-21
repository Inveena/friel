package org.friel.functions.v3;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

/** One bounded compiler subprocess and a fresh generated class directory for each execution. */
final class RuneRunner {
  private RuneRunner() {}

  static JsonNode run(JsonNode step, JsonNode inputs, ConnectedRuneExecution.Source source)
      throws Exception {
    Path root = Files.createTempDirectory("function-kit-");
    try {
      Path compiled = Files.createDirectory(root.resolve("classes"));
      ObjectNode input = JsonNodeFactory.instance.objectNode();
      var rune = step.path("rune");
      input.put("entryClass", source.entryClass());
      input.set("ports", rune.path("inputs"));
      input.set("output", rune.path("output"));
      input.set("inputs", inputs);
      input.set("localTypes", rune.path("localTypes"));
      var checks = input.putArray("checks");
      for (String phase : List.of("conditions", "postconditions")) {
        for (var check : rune.path(phase)) {
          checks
              .addObject()
              .put("id", check.path("id").asText())
              .put("name", check.path("name").asText())
              .put("phase", phase);
        }
      }
      String namespace = source.entryClass().split("\\.functions\\.")[0];
      Files.writeString(
          root.resolve("compiler.yml"),
          "model:\n  name: Portable function\n"
              + "  defaultSerialisationFormat: RUNE_JSON\ndependencies:\ngenerators:\n"
              + "  namespaces:\n  - "
              + namespace
              + "\n");
      Files.writeString(root.resolve("function.rosetta"), source.rune());
      Files.writeString(root.resolve("request.json"), input.toString());
      String cp =
          Arrays.stream(System.getProperty("java.class.path").split(File.pathSeparator))
              .map(p -> Path.of(p).toAbsolutePath().toString())
              .collect(Collectors.joining(File.pathSeparator));
      var launcher =
          new ProcessBuilder(
              Path.of(System.getProperty("java.home"), "bin", "java").toString(),
              "-Xss16m",
              "-Xmx1200m",
              "-Djava.io.tmpdir=" + root,
              "-cp",
              compiled + File.pathSeparator + cp,
              CompilerWorker.class.getName(),
              root.toString());
      launcher.environment().clear();
      var child =
          launcher
              .directory(root.toFile())
              .redirectErrorStream(true)
              .redirectOutput(root.resolve("compiler.log").toFile())
              .start();
      try {
        if (!child.waitFor(90, TimeUnit.SECONDS))
          throw new Failure(503, "COMPILER_TIMEOUT", "The compiler did not finish in 90 seconds.");
        if (child.exitValue() != 0) {
          if (Boolean.getBoolean("friel.functions.debug"))
            System.err.println(Files.readString(root.resolve("compiler.log")));
          throw new Failure(
              503, "COMPILE_ERROR", "Rune could not compile or start the generated function.");
        }
        return FunctionKit.JSON.readTree(root.resolve("outcome.json").toFile());
      } finally {
        if (child.isAlive()) child.destroyForcibly().waitFor();
      }
    } finally {
      try (var paths = Files.walk(root)) {
        for (var path : paths.sorted(Comparator.reverseOrder()).toList())
          Files.deleteIfExists(path);
      }
    }
  }
}
