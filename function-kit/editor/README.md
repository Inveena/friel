# Design Studio function editor

Use a desktop browser to build one function, run sample values and read its generated Rune. All checks and calculations use the local Function Kit. The browser has no separate evaluator.

## Start

From the kit root, build with the prerequisites in the kit README and then launch the editor.

```sh
python3 -B build.py
python3 -B editor/launch.py
```

Use Python 3.10 or newer and a current desktop browser. Add `--no-browser` to print the local URL without opening it. The server uses a temporary port on 127.0.0.1. Keep the terminal open. Stop the server with Ctrl-C when finished.

## Try two fees

The sample opens with three units at a tariff of four. Choose **Run function**. The first run can take several seconds while Rune compiles locally. Expect **24**. Change Units to zero and run again for **0**. A negative quantity fails the named condition *Units must be non-negative*. The tariff may be negative.

To build this yourself, choose **New** and give the function a name and purpose.

1. Add a required integer input named Units and a required decimal input named Tariff.
2. Add a condition named Units must be non-negative. Click its formula, choose **At least**, then select Units on the left and an integer value of 0 on the right. Apply.
3. Add a calculation named Fee. Set it to Units multiplied by Tariff. This creates a reusable alias.
4. Name the required decimal result Charge. Select **If / then / otherwise**. If Units equals integer 0, return decimal 0. Otherwise select **Add** and use the Fee calculation for both operands.
5. Use **Check function** to validate the definition. Enter sample values and run. Replace the last addition with a single Fee. The same three units at four now return **12**, revealing the missing second fee. **Undo** restores the addition.
6. **View Rune** shows the generated source. **Verify Rune** separately compiles and runs this exact source and compares its outcome for the current sample. This only checks the selected sample. **Download Rune** saves the displayed source.

## Save and reopen

**Save file** validates the function and previews the JSON. Choose **Download JSON** and check that the file appears in your downloads. **Open file** reads a local JSON definition. Opening a file never overwrites the original file. Review names, purpose and literals before sharing a definition or its Rune.

Unsaved edits, undo history and sample values last only in this tab. The downloaded JSON preserves function and rule identities and excludes sample values. Renaming a referenced input or calculation updates the labels wherever it is used. Remove references before deleting an input or calculation.

## Supported definitions

The visual editor supports single required or optional scalar inputs and one scalar result. It offers typed values, arithmetic, comparisons, Boolean and presence checks, ordered branches, named calculations, conditions and postconditions. For exact quantities use plain decimal digits and an optional sign and decimal point. To omit an optional text input, select **Omit value**. An empty text value differs from an omitted value.

Local record types, repeated values, constrained ports, additions and unsupported expression kinds are outside this visual profile. Unsupported files leave the draft unchanged. Check the engine capabilities and limits before authoring larger functions.

## Developer checks

```sh
python3 -B editor/smoke.py
node editor/browser-test.cjs
```

The first command needs the built kit and Python standard library only. It tests the loopback session, asset allowlist, exact round trip, malformed files and source generation. The second is an optional headless test with Node.js 20+ and Playwright 1.62.1 available to Node. Use its local Chromium or set `CHROME_BIN` to a Chromium executable. For screenshots set `KIT_SHOTS` to an existing scratch directory. The browser uses a temporary profile and synthetic data, blocks external page requests and checks creation, restart, editing, execution, safe import, source download and verification.
