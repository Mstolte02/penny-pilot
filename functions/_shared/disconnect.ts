import { adminGraphql } from './graphql';
import { decryptAccessToken, removeAccessToken } from './plaid';

export type StoredItem = { id: string; access_token_ciphertext: string; institution_name: string | null };

export type DisconnectDeps = {
  decrypt: (ciphertext: string) => Promise<string>;
  /** /item/remove. Already treats ITEM_NOT_FOUND as removed. */
  remove: (accessToken: string) => Promise<void>;
  dropRow: (userId: string, itemId: string) => Promise<void>;
};

async function dropItemRow(userId: string, itemId: string) {
  await adminGraphql(
    `mutation Drop($id: uuid!, $userId: uuid!) {
      delete_plaid_items(where: {id: {_eq: $id}, user_id: {_eq: $userId}}) { affected_rows }
    }`,
    { id: itemId, userId }
  );
}

const defaultDeps: DisconnectDeps = { decrypt: decryptAccessToken, remove: removeAccessToken, dropRow: dropItemRow };

/**
 * Closes each Item at Plaid and deletes its row right after, so a retry only
 * works on what is left. A token that cannot be decrypted can never be sent to
 * Plaid again; its row is deleted and the Item id is logged so it can be closed
 * from the Plaid dashboard.
 */
export async function disconnectAllItems(userId: string, items: StoredItem[], deps: DisconnectDeps = defaultDeps) {
  const removed: string[] = [];
  const failed: string[] = [];
  await Promise.all(
    items.map(async (item) => {
      const name = item.institution_name ?? 'one of your banks';
      let accessToken: string | null = null;
      try {
        accessToken = await deps.decrypt(item.access_token_ciphertext);
      } catch (error) {
        console.error(`Plaid token for item row ${item.id} could not be decrypted; deleting the row without /item/remove`, error);
      }
      try {
        if (accessToken !== null) await deps.remove(accessToken);
      } catch (error) {
        console.error(`Plaid /item/remove failed for item row ${item.id}`, error);
        failed.push(name);
        return;
      }
      try {
        await deps.dropRow(userId, item.id);
        removed.push(name);
      } catch (error) {
        console.error(`Could not delete item row ${item.id} after Plaid removed it`, error);
        failed.push(name);
      }
    })
  );
  return { removed, failed };
}
