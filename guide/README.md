# Five minutes with a collateral rule

[Back to Friel](../README.md) · [Try a simpler calculation](../QUICKSTART.md)

Follow these screenshots without installing anything. To build along, open the [unsigned Windows 1.0.0 preview](https://github.com/Inveena/friel/releases/tag/v1.0.0-windows-preview.1) or the [Mac 1.0.0 release](https://github.com/Inveena/friel/releases/tag/v1.0.0) and allow extra time. All facts are fictional.

> Pay the full shortfall if it reaches USD 100. Pay nothing during a dispute.

**Predict the payment first.** Exposure is USD 250. The counterparty has posted USD 150. Nobody disputes the figures. Does the threshold reduce the payment or trigger it?

## Minute 1 · Record the facts

Create a contract and open Design Studio. Use **Add step → Observe** once per fact. Choose USD for both **Exposure** and **Posted** and record an external source for each. Use a yes/no value for **Disputed** and record who makes that decision. The decision is supplied separately from the figures.

## Minute 2 · Calculate the shortfall

Choose **Add step → Determine**. Add Exposure and Posted from **Previous results**. Choose the greater of Exposure minus Posted and a fixed USD 0. This prevents an excess deposit from becoming a negative payment. Name the output **Shortfall** and apply the step.

![Shortfall calculation with a zero floor](Shortfall.png)

## Minute 3 · Apply the exception first

Add another Determine step. Use Disputed and Shortfall from Previous results. Start with **If**. When Disputed is true, return USD 0. Nest a second **If** inside **Otherwise**. If Shortfall is greater than or equal to USD 100, return Shortfall. Otherwise return USD 0. Name the output **Call** and select it as the contract result during review.

![Two nested conditions with the dispute checked first](Call.png)

## Minute 4 · Test the boundary

Open **Tests → New test**. Keep Posted at USD 150. Predict the payment before running each example. Recording your expectation in Friel is optional.

| Exposure | Disputed | Expected Call | Reason |
| ---: | :---: | ---: | --- |
| USD 250 | No | USD 100 | Exactly at the threshold |
| USD 249.99 | No | USD 0 | One cent below |
| USD 300 | Yes | USD 0 | The dispute takes priority |
| USD 300 | No | USD 150 | The entire shortfall is due |

## Minute 5 · Check the reasoning

Open **Explain** for the first test. Follow the shortfall through to Call. The threshold triggers payment of the full USD 100. Subtracting the threshold would incorrectly give zero.

![Boundary test in the fictional collateral example](call-Boundary.png)

You can view Rune and download an unapproved draft of any valid saved contract without running a test.

To download an approved package, run at least one successful whole-contract test that the generated Rune reproduces for this saved version. Resolve any outstanding failures or mismatches, then select **Approve for export**. Download the approved package separately. Check the rule against the wording even when the results match. See [what verification means](../README.md#what-verification-means).
