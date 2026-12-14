import { readFileSync } from 'fs';
import { join } from 'path';

// On a phone the bill list is long; a panel opened at the top of it was off screen after the tap.
test('bill panels open inside the card that was tapped', () => {
  const source = readFileSync(join(__dirname, '../src/app/cycle.tsx'), 'utf8');
  for (const [state, panel] of [['editingBill', 'billForm'], ['payModalBill', 'payPanel'], ['overrideBill', 'overridePanel'], ['debtDeleteBill', 'debtDeletePanel']]) {
    expect(source).toContain(`{${state}?.id === bill.id ? ${panel} : null}`);
  }
  // A panel whose card is filtered out or in a collapsed group still opens, at the top.
  for (const [state, panel] of [['overrideBill', 'overridePanel'], ['editingBill', 'billForm'], ['payModalBill', 'payPanel'], ['debtDeleteBill', 'debtDeletePanel']]) {
    expect(source).toContain(`{inCard(${state}) ? null : ${panel}}`);
  }
  expect(source).toContain("collapsedGroups[group.groupId ?? 'no_group'] ? [] : filterBillStates(group.billStates, filter)");
});
