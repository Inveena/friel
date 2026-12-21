# Portable function API v1

## Call convention

Use `org.friel.functions.FunctionKit.invoke(operation, requestJson)` with two strings. It returns a JSON string. Include `build/friel-function-kit-1.0.0.jar` and the locked `build/lib/*` on the class path. The [Java caller](tests/Consumer.java) in the source candidate uses only this public entry point. The command line takes the operation as its only argument and reads the same request from standard input. Read the JSON `ok` field for operation success. Failure to launch the process or verify the installed software must be treated as an execution outage.

Each request is one UTF-8 JSON object of at most 2 MiB. Duplicate keys, extra top-level fields and trailing values are rejected. The engine performs no caller file reads or writes. The caller controls storage of its definition. Compilation uses private temporary files removed on completion.

| Operation | Request fields | Success fields |
|---|---|---|
| `describeCapabilities` | Empty object | Engine and format version, types, expression forms, presence policy, limits, precision and Rune version |
| `readFunction`, `writeFunction` | `definition` | Validated definition and digest |
| `validateFunction` | `definition` | Digest and inferred expression types by node ID |
| `generateRune` | `definition` | Source, source digest and expression occurrence map |
| `runFunction` | `definition`, `inputs` | Typed outcome from compiled Rune |
| `verifyRune` | `definition`, `inputs`, exact `source` from generation | Verified flag, outcome, version and digests of the definition, inputs, native source, readable source and outcome |

Every response includes `ok`, `format`, `engineVersion` and `findings`. The engine returns a definition only after validation succeeds. Save the returned object as a complete JSON file. Use a separate working copy for unfinished work. Preserve the previous file on any error. Version 1.0.0 has no implicit migrations.

## Definition and identities

The file envelope has exactly two fields. `format` is `friel.function/1` and `function` holds a `native-connected/7` function. The [two-fee example](examples/two-fees.json) is a complete working file. Names and purpose are editable text. All rule, declaration and expression identities must be unique canonical lowercase UUIDs in the function. IDs survive renames. Give each use its own expression node ID, even when two branches reference the same calculation.

The function record consists of `id`, `name`, `purpose` and `rune`. The latter contains the following closed fields.

| Field | Contents |
|---|---|
| `inputs`, `output` | An ordered array of ports and a single output port. Every port has id, name, type, min and max. Optional constraints are type specific. |
| `localTypes` | Declarations named by UUID. Kinds include record with fields and conditions, enum with members, choice with alternatives and typeAlias with a base type and constraints. |
| `aliases` | Ordered declarations with id, name and expression. A calculation can reference preceding aliases, inputs and available local symbols. A forward reference cannot be resolved. |
| `conditions`, `postconditions` | Ordered named Boolean checks with id, name and expression. A result reference is available only after assignment. |
| `set`, `additions` | One assignment and an ordered array of list additions. Each has id, target equal to the output ID and expression. |

Every expression has `kind` and `nodeId`. A typed literal has a scalar kind and `value`. A `reference`, `alias` or `result` holds `inputId`, `aliasId` or `outputId` respectively. Binary nodes have `left` and `right`. Unary checks have `value`. A conditional uses `kind: "if"`, an ordered `rules` list of id, when and then expressions, plus `otherwise`. An `empty` expression specifies a type. The capability response enumerates the language. Some combinations require presence guards or typed binders. The editor lists its narrower set separately. A successful validation does not promise successful compilation or policy approval.

## Values and precision

The `inputs` object uses input UUIDs as keys. Supply decimal and whole-number **strings** using ordinary decimal notation. Whole numbers range from −999999999 through 999999999. Decimal inputs accept up to 1000 significant digits and 1000 fractional places. Boolean values are JSON booleans. Text and ISO date or time values are strings. A zoned date and time requires an offset consistent with any supplied region. Multiple values use JSON arrays. A closed category takes `enumId` and `memberId`. Structured values contain `typeId` and a `fields` object keyed by field UUIDs. Omit an absent input. Explicit null is invalid. Presence, zero, false, an empty list and a present empty record are distinct.

Port min and max are occurrence counts. A max of `"*"` indicates an unbounded declaration subject to the execution limit of 1024 items. Numeric bounds belong in `constraints` or a named check. Decimal literals retain their spelling on read and write. The compiler uses Rune 10.10.0 arithmetic. This version adds no configurable financial rounding rule. Do not infer an agreement’s rounding policy from a generated decimal.

## Results and findings

`RESULT` contains type and value. `ABSENT` has no value. `REJECTED` contains the failed condition ID, phase and name. A deliberate rule rejection is an executed outcome and may pass verification. Input failures and compiler faults have `ok: false`. Execution failure must never stand in for a rejection. Treat a verification failure as unverified even if an outcome is available.

A finding contains code, message, nodeId and a JSON pointer path. An empty ID denotes a file, request or system issue. `BAD_JSON`, `SCHEMA-001`, `UNSUPPORTED_FORMAT` and `PROFILE-001` identify unsupported files or constructs. `IDENTITY-001`, `REF-001`, `LIMIT-001` and `RULE_INVALID` identify identity, binding, budget or rule findings. `REQUIRED-001`, `NUMBER-001`, `INTEGER-001`, `TEMPORAL-001` and `INPUT_ERROR` identify invalid values. `SOURCE_MISMATCH`, `COMPILE_ERROR`, `COMPILER_TIMEOUT`, `EXECUTION_ERROR` and `OUTCOME_MISMATCH` block verification.

## Verification and compatibility

SHA-256 digests use UTF-8. Object keys in the definition and input digest are sorted recursively. Arrays, exact decimal strings, reference identities, alias order, rule order and operand order are retained. Source offsets are zero-based Java UTF-16 indexes into that exact source string.

The native execution uses the profile's ID-based symbol names. Export gives input, alias, check and function symbols readable labels with stable disambiguation. Verification first checks that the supplied text exactly equals the generated export. It then compiles and executes both forms separately using fresh Java processes, generated-class directories and the same pinned FINOS compiler. It compares presence, result type, values, condition identity and ordered check outcomes. This tests translation fidelity. It shares the emitter and compiler, so independent expected business values remain essential. The one-fee mutation intentionally demonstrates this distinction.

This is the first version. Incompatible meaning requires a new format major. For rollback keep the prior binary and file copies together. Open a newer file only with a compatible reader. An unsupported version produces a diagnostic and no rewritten file.
