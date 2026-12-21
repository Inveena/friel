# Release checks

## Source preview

1. Stage only reviewed files with the intended permissions and licence notices. Review every addition and the exact archive, including metadata, fixtures and embedded assets.
2. Build in a fresh checkout with empty dependency folders. Fetch only the locked public dependencies. Run the full checks in the README, including independent Rune execution. Reopen a fictional contract and compare the export with the approved bytes.
3. Review licence coverage and source provenance. Test the private reporting channel. Keep contribution checks separate from signing credentials, deployment access and production data.
4. Obtain approval for the specific source revision and release terms. Publish the approved source and its digest only. Keep prior revisions available for rollback.

## Application downloads

A source release does not authorise a binary release. Before distributing an app, complete runtime and library redistribution checks and include applicable notices and source access. Increment the build number for a changed package, sign it for distribution, notarise it and test the actual download on an independent clean Mac with normal protections enabled.

Verify the inventory, backup, recovery, failed update, offline operation, review and export. A mismatch, failed verification or stale approval must block release of the changed code. Confirm supported formats and document migration limits. Preserve the earlier version and library separately. Obtain approval for the exact package before distribution.
