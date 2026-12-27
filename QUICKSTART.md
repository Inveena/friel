# Your first calculation

Open the [unsigned Windows 1.0.0 preview](https://github.com/Inveena/friel/releases/tag/v1.0.0-windows-preview.1) or the [Mac 1.0.0 release](https://github.com/Inveena/friel/releases/tag/v1.0.0). Keep Friel running. On Windows, keep the browser tab open too. Use fictional data only.

## A service fee

1. Create a contract and open Design Studio.
2. Add an Observe step named Visits. Choose Number and the source of the figure.
3. Add a Determine step to open Function Builder. Select Visits from Previous results. Multiply it by a fixed USD 4. Name the output Fee. Apply the step and choose Fee as the contract result.
4. Open Tests. For three visits expect USD 12. Try zero visits too. Check the working and whether code verification finishes. After an interruption reopen Tests and use Retry check if offered.

The calculation runs first. Friel also compiles and executes the generated Rune to check the same inputs. Comparing both with an independently predicted outcome helps catch a mistaken rule. Review the source wording yourself. Recording expected results is optional.

You can view Rune and download an unapproved draft of any valid saved contract without running a test.

To download an approved package, run at least one successful whole-contract test that the generated Rune reproduces for this saved version. Resolve any outstanding failures or mismatches, then select **Approve for export**. Download the approved package separately.

## Keeping your work

**Windows** — Follow the [Windows storage and removal instructions](windows/README.md#your-files).

**Mac** — Quit Friel before copying the entire adjacent Friel Community Data folder to a private backup. Restore it beside a fresh copy of the same app in a separate folder. Reopen and check the saved work before retiring the old copy. Keep other versions and libraries separate. To uninstall, quit and move only the app to the Trash. Retain the library until you have decided how to handle the saved information.

## Check an exception or a rate

Choose If and add a comparison. Give each outcome a value, or choose No result for one outcome. A conditional input marked “Only if used” can stay blank until that outcome applies. A separate Observe step still records its own fact. Check both outcomes and the exact threshold.

When rounding a percentage, choose the convention in your agreement. At two decimal places, 5.555% becomes 5.56% as a displayed percentage. As a decimal rate, 0.05555 becomes 0.06, or 6%. Older saved rounding rules use the decimal rate. Confirm your expected result independently before relying on it.

For deadlines, enter a whole number of business days from 1 to 260. Friel skips weekends and any dates you exclude. If a rule grows too large to verify, create an earlier Determine step and use its output in the next step. Recheck the outcome after splitting, especially if a division or rounding decision is involved.
