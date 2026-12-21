// Translate only complete system messages. Never rewrite a name, rule, source, saved record or verification input.
window.FrielMessage = (() => {
 const messages = new Map([
  ["Approve this test from its Owen test batch.", "Review this test in its original batch before approval."],
  ["Choose a smart contract containing 1–200 components.", "Choose a contract with 1 to 200 steps."],
  ["Choose a smart contract.", "Choose a contract."],
  ["Choose a supported smart contract.", "Choose a supported contract."],
  ["Consider Owen’s suggested expected result before recording this review.", "Review the suggested result before recording your decision."],
  ["Finish the contract's output definitions in Composition Canvas before testing.", "Choose the contract result in Design Studio before testing."],
  ["Function added to your smart contract draft. Select Save on the canvas to keep this change.", "Function added to your contract draft. Save the draft in Design Studio to keep this change."],
  ["The saved smart contract changed. Refresh this page before generating or downloading.", "The saved contract changed. Refresh this page before generating or downloading."],
  ["The saved smart contract is unavailable.", "The saved contract is unavailable."],
  ["The smart contract changed. Refresh its latest version; your test inputs are retained.", "The contract changed. Refresh to see the latest version. Your test inputs are saved."],
  ["The test belongs to another smart contract.", "The test belongs to another contract."],
  ["This smart contract was updated in another tab. Your function edits are saved. Select Review component, then reopen the function to apply them.", "This contract was updated in another tab. Your function edits are saved. Reopen the step in Design Studio to apply them."],
  ["Use one to 200 workflow steps.", "A contract must have between 1 and 200 steps."],
  ["Use the playground editor.", "Open this function in Function Builder."]
 ]);
 return text => messages.get(text) ?? text;
})();
