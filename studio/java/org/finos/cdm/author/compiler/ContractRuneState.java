package org.finos.cdm.author.compiler;

import com.fasterxml.jackson.databind.node.ArrayNode;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import static org.finos.cdm.author.persistence.NativeCompositionRecords.JSON;

/** The business results recorded by a composition, in the saved step order. */
final class ContractRuneState {
    static final String OUTPUT = "contractState";

    private final String type;
    private final Set<String> symbols;
    private final StringBuilder declarations = new StringBuilder();
    private final StringBuilder assignments = new StringBuilder();
    private final Map<String, String> fieldByExpression = new LinkedHashMap<>();
    private final ArrayNode fields = JSON.createArrayNode();

    ContractRuneState(String contractName, Set<String> typeNames, Set<String> symbols) {
        this.symbols = symbols;
        type = BusinessRuneSource.business(contractName + " State", true, "ContractState", typeNames);
    }

    String record(String occurrence, String label, String declaration, String expression) {
        String field = BusinessRuneSource.business(label, false, "stepResult", symbols);
        String read = "(" + OUTPUT + " -> " + field + ")";
        declarations.append("    ").append(field).append(" ").append(declaration).append("\n");
        assignments.append("    set ").append(OUTPUT).append(" -> ").append(field)
            .append(":\n        ").append(expression).append("\n");
        fieldByExpression.put(read, field);
        fields.addObject().put("occurrenceId", occurrence).put("name", label)
            .put("field", field).put("declaration", declaration);
        return read;
    }

    String result(String occurrence, String label, String declaration, String expression) {
        String existing = fieldByExpression.get(expression);
        if (existing != null) return existing;
        return fieldByExpression.get(record(occurrence, label, declaration, expression));
    }

    String typeDeclaration() {
        return "type " + type + ":\n" + declarations + "\n";
    }

    String outputDeclaration(String field) {
        return "    output:\n        " + OUTPUT + " " + type + " (1..1) <\"Contract result: " + field + "\">\n";
    }

    String assignments() {
        return assignments.toString();
    }

    ArrayNode fields() {
        return fields;
    }
}
