/**
 * Who sees mail that was not made into an RFQ. One place for the rule, as SQL, so the lists, the counts and the actions cannot disagree.
 *
 * A card ("Mail that needs a person") or a "Not read as RFQs" row of a PERSONAL mailbox belongs to that mailbox's user ONLY. Nobody else sees it or acts on it: not the Owner, not a Manager,
 * not the Admin (the Admin sees the list of mailboxes, never their mail). A card or row of the COMMON mailbox (or of no mailbox) is seen by the people who work RFQs:
 * coordinators, and an Owner the Admin marked as also a coordinator.
 * `row` is the table or alias that has mailbox_id and tenant_id; `userParam` is the number of the query parameter holding the signed-in person's id. Both come from code, never from input.
 */
const sharedBy = (userParam: number) =>
  `EXISTS (SELECT 1 FROM app_user vu WHERE vu.id = $${userParam}::uuid AND vu.status = 'active' AND (vu.role = 'coordinator' OR (vu.role = 'owner' AND vu.also_coordinator)))`;

export const cardVisibleSql = (row: string, userParam: number) =>
  `(EXISTS (SELECT 1 FROM mailbox vm WHERE vm.id = ${row}.mailbox_id AND vm.tenant_id = ${row}.tenant_id AND vm.kind = 'personal' AND vm.user_id = $${userParam}::uuid)`
  + ` OR ((${row}.mailbox_id IS NULL OR EXISTS (SELECT 1 FROM mailbox vm WHERE vm.id = ${row}.mailbox_id AND vm.tenant_id = ${row}.tenant_id AND vm.kind = 'common')) AND ${sharedBy(userParam)}))`;

export const ignoredVisibleSql = (row: string, userParam: number) => cardVisibleSql(row, userParam);
