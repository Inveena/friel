package org.finos.cdm.author.workspace;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.finos.cdm.author.function.RuneFunctions.Failure;

import java.util.List;
import java.util.Set;

import static org.finos.cdm.author.persistence.NativeCompositionRecords.closed;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.object;

/** An agreed term has one identity across its raw value and confirmation status. */
final class AgreementTermIdentity {
    private AgreementTermIdentity() {}

    static ObjectNode schema() {
        ObjectNode fields = object();
        for (String member : List.of("key", "term", "appliesTo", "unit", "part"))
            fields.putObject(member).put("type", "string");
        ((ObjectNode)fields.path("part")).putArray("enum").add("value").add("status");
        ObjectNode result = object();
        result.putArray("anyOf").add(FrameworkInputs.shape(fields)).addObject().put("type", "null");
        return result;
    }

    static void check(JsonNode input) {
        if (!input.hasNonNull("agreementTerm")) return;
        JsonNode identity = input.path("agreementTerm");
        closed(identity, "key", "term", "appliesTo", "unit", "part");
        String subject = "Input or record field “" + input.path("key").asText() + "”: ";
        if (!input.path("origin").asText().equals("agreement"))
            throw bad(subject + "agreementTerm requires origin agreement. Use agreementTerm null for other origins.");
        if (!identity.path("key").asText().matches("[A-Za-z][A-Za-z0-9_]{0,79}"))
            throw bad(subject + "agreementTerm.key must be 1–80 letters, digits or underscores, starting with a letter.");
        if (identity.path("term").asText().isBlank())
            throw bad(subject + "agreementTerm.term must name the agreed term.");
        if (!Set.of("value", "status").contains(identity.path("part").asText()))
            throw bad(subject + "agreementTerm.part must be value or status.");
        for (String member : List.of("term", "appliesTo", "unit"))
            if (!identity.path(member).isTextual() || identity.path(member).asText().length() > 180)
                throw bad(subject + "agreementTerm." + member + " must be text of at most 180 characters.");
        if (identity.path("part").asText().equals("status")
                && (!input.path("type").asText().equals("string") || !input.path("max").asText().equals("1")))
            throw bad(subject + "agreementTerm.part status requires type string and max 1.");
    }

    static boolean sameTerm(JsonNode value, JsonNode status) {
        return value.path("part").asText().equals("value")
            && status.path("part").asText().equals("status")
            && value.path("key").equals(status.path("key"));
    }

    private static Failure bad(String message) {
        return new Failure(422, "OWEN-PLAN-FALLBACK", message);
    }
}
