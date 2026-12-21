"""Public synthetic acceptance. Run on an installed kit with no network."""
from copy import deepcopy
from decimal import Decimal
import json
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
cli = root / "bin/function-kit"
example = json.loads((root / "examples/two-fees.json").read_text())
units, tariff = json.loads((root / "examples/inputs.json").read_text())
condition = example["function"]["rune"]["conditions"][0]["id"]
count = 0


def call(op, ok=True, raw=None, **kwargs):
    global count
    result = subprocess.run([cli, op], input=raw or json.dumps(kwargs), text=True,
                            capture_output=True, check=True, timeout=200)
    data = json.loads(result.stdout)
    assert data["ok"] is ok, (op, data)
    assert not result.stderr, result.stderr
    count += 1
    if not ok:
        assert all({"code", "nodeId", "path", "message"} <= f.keys() for f in data["findings"]), data
    return data


def test_transport():
    caps = call("describeCapabilities")
    assert "reference" in caps["expressions"] and caps["format"] == example["format"]
    assert call("invalidOperation", False)["findings"][0]["code"] == "OPERATION"
    assert call("readFunction", False, '{"definition":{},"definition":{}}')["findings"][0]["code"] == "BAD_JSON"
    written = call("writeFunction", definition=example)
    read = call("readFunction", definition=written["definition"])
    assert read["definition"] == written["definition"] == example
    assert read["definitionDigest"] == written["definitionDigest"]
    changed = deepcopy(example)
    changed["format"] = "friel.function/99"
    assert call("readFunction", False, definition=changed)["findings"][0]["code"] == "UNSUPPORTED_FORMAT"
    assert changed["format"].endswith("99")
    for path in ([], ["function"], ["function","rune"], ["function","rune","inputs",0],
                 ["function","rune","set","expression","otherwise"]):
        changed = deepcopy(example)
        node = changed
        for key in path:
            node = node[key]
        node["unrecognised"] = "TEST_ANNOTATION_614a3"
        state = call("writeFunction", False, definition=changed)
        assert "definition" not in state and "TEST_ANNOTATION_614a3" not in json.dumps(state)
    for kind in ("missing", "self-reference", "duplicate", "unknown", "optional"):
        changed = deepcopy(example)
        r = changed["function"]["rune"]
        if kind == "missing":
            r["inputs"].pop()
        elif kind == "self-reference":
            r["aliases"][0]["expression"] = dict(kind="alias", nodeId=condition.replace("006","091"),
                                                aliasId=r["aliases"][0]["id"])
        elif kind == "duplicate":
            r["aliases"][0]["id"] = r["inputs"][0]["id"]
        elif kind == "unknown":
            r["set"]["expression"]["kind"] = "futureOperation"
        else:
            r["inputs"][1]["min"] = 0
        for operation in ["validateFunction", "writeFunction", "generateRune"]:
            data = call(operation, False, definition=changed)
            assert data["findings"][0]["path"].startswith("/definition/function")
    for inputs in ({units:"1"}, {units:3,tariff:"4"}, {units:"2.5",tariff:"4"}, {units:"1",tariff:None}):
        data=call("runFunction",False,definition=example,inputs=inputs)
        assert data["outcome"]["status"]=="INPUT_ERROR" and "value" not in data["outcome"]
    generated=call("generateRune",definition=example)
    assert "i_Units" in generated["source"] and "a_Fee" in generated["source"]
    assert generated["nodeMap"] and "Charge" in generated["source"]
    assert call("verifyRune",False,definition=example,inputs={},source=generated["source"]+" ")["verified"] is False
    print("PASS version, exact round trip, references, unknown content, typed diagnostics and altered export",flush=True)


def verify(definition, inputs, status, value=None, rejection=None):
    generated = call("generateRune",definition=definition)
    result = call("verifyRune",definition=definition,inputs=inputs,source=generated["source"])
    assert result["verified"] and generated["sourceDigest"] == result["sourceDigest"], result
    assert result["sourceDigest"] != result["nativeSourceDigest"]
    outcome = result["outcome"]
    assert outcome["status"] == status, outcome
    if rejection:
        assert outcome["conditionId"] == rejection and "value" not in outcome
    if status == "RESULT":
        if type(value) == Decimal:
            assert Decimal(outcome["value"]) == value, outcome
        else:
            assert type(value) == type(outcome["value"]) and outcome["value"] == value, outcome
    elif status == "ABSENT":
        assert "value" not in outcome
    print("PASS two compilations", status, value if value is not None else rejection, flush=True)
    return result


def simple(t, minimum=1, maximum=1):
    changed = deepcopy(example)
    r = changed["function"]["rune"]
    r["conditions"] = []
    r["aliases"] = []
    r["inputs"] = r["inputs"][:1]
    for port in (r["inputs"][0], r["output"]):
        port.update(type=t,min=minimum,max=maximum)
    r["set"]["expression"] = dict(kind="reference",nodeId=condition,inputId=units)
    return changed


def test_compiler():
    base=verify(example,{units:"3",tariff:"4"},"RESULT",Decimal(24))
    verify(example,{units:"0",tariff:"4"},"RESULT",Decimal(0))
    verify(example,{units:"-1",tariff:"4"},"REJECTED",rejection=condition)
    verify(example,{units:"3",tariff:"-4.01"},"RESULT",Decimal("-24.06"))
    one=deepcopy(example)
    expr=one["function"]["rune"]["set"]["expression"]
    expr["otherwise"]=expr["otherwise"]["left"]
    mutation=verify(one,{units:"3",tariff:"4"},"RESULT",Decimal(12))
    assert mutation["definitionDigest"]!=base["definitionDigest"]
    assert Decimal(mutation["outcome"]["value"])!=Decimal(24)
    post=deepcopy(example)
    r=post["function"]["rune"]
    c=r["conditions"].pop()
    c["name"]="Charge must be non-negative"
    c["expression"]["left"]=dict(nodeId=c["expression"]["left"]["nodeId"],kind="result",outputId=r["output"]["id"])
    r["postconditions"].append(c)
    reject=verify(post,{units:"2",tariff:"-4"},"REJECTED",rejection=condition)
    assert reject["outcome"]["phase"]=="postconditions"
    verify(simple("boolean"),{units:False},"RESULT",False)
    verify(simple("number",0),{},"ABSENT")
    verify(simple("date"),{units:"2032-02-29"},"RESULT","2032-02-29")
    verify(simple("number",0,"*"),{units:[]},"RESULT",[])
    record_id=condition.replace("006","091")
    record=simple(record_id,0)
    r=record["function"]["rune"]
    r["localTypes"]=[dict(id=record_id,kind="record",name="Detail",conditions=[],
                          fields=[dict(id=tariff,name="Note",type="string",min=0,max=1)])]
    verify(record,{},"ABSENT")
    empty=dict(typeId=record_id,fields={})
    verify(record,{units:empty},"RESULT",empty)


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Enable Python assertions")
    test_transport()
    with tempfile.TemporaryDirectory() as tmp:
        cp="build/friel-function-kit-1.0.0.jar:build/lib/*"
        subprocess.run(["javac","-proc:none","-cp",cp,"-d",tmp,"tests/Consumer.java"],cwd=root,check=True)
        subprocess.run(["java","-cp",tmp+":"+cp,"Consumer"],cwd=root,check=True)
    test_compiler()
    print("PASS",count,"CLI requests")
