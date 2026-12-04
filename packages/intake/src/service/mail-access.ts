/**
 * Who sees mail that was not made into an RFQ. One place for the rule, as SQL, so the lists, the counts and the actions cannot disagree.
 * A card ("Mail that needs a person") of the common mailbox, or of no mailbox, is seen by everyone signed in. A card of a personal mailbox is seen by that mailbox's owner and by the Owner role.
 * A "Not read as RFQs" row of a personal mailbox is seen by that mailbox's owner ONLY (the Owner role gets a count per person, nothing else).
 * `row` is the table or alias that has mailbox_id and tenant_id; `userParam` is the number of the query parameter holding the signed-in person's id. Both come from code, never from input.
 */
const commonOrOwn = (row: string, userParam: number) =>
  `(${row}.mailbox_id IS NULL OR EXISTS (SELECT 1 FROM mailbox vm WHERE vm.id = ${row}.mailbox_id AND vm.tenant_id = ${row}.tenant_id AND (vm.kind = 'common' OR vm.user_id = $${userParam}::uuid)))`;

export const cardVisibleSql = (row: string, userParam: number) =>
  `(${commonOrOwn(row, userParam)} OR EXISTS (SELECT 1 FROM app_user vu WHERE vu.id = $${userParam}::uuid AND vu.role = 'owner'))`;

export const ignoredVisibleSql = (row: string, userParam: number) => commonOrOwn(row, userParam);
