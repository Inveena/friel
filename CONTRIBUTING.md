# Contributing to Friel Community

For this developer preview, start with a reproducible issue or discuss a proposed change with the maintainers. Submit only material you have permission to share. Review the [licence](LICENSE) and [third-party terms](THIRD_PARTY.md) first.

Start with one short example that another author could check by hand. Describe what you expected, what happened and which version you used. Use invented names and values. Keep real documents and screenshots of client work private.

For a calculation change, include the example, a boundary case and an invalid case. State separately what should happen for zero, an absent result and a rejected input. Compare the business expectation with both execution paths. Changing an expected value just to match the implementation would defeat that check.

For an interface change, show the steps before and after, include keyboard navigation and check a narrow window. Keep existing approvals tied to the exact tested definition. Use a fresh workspace for every demonstration.

Run the checks in the [setup guide](README.md). Describe any checks you could not run. Keep libraries, workspace files, exports and build products out of source changes. Handle security concerns through [private reporting](SECURITY.md).
