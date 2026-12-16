/** @jest-environment node */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const session = 'X-Hasura-User-Id';
const table = (name: string) => parse(readFileSync(path.join(
  process.cwd(), 'nhost/metadata/databases/default/tables', name + '.yaml'
), 'utf8'));

// These checks exercise the source of the deployed permissions. A live two-account
// check still belongs in release QA.
describe('Nhost account isolation', () => {
  test.each(['auth_users', 'public_profiles', 'public_user_app_state', 'public_user_consents'])(
    '%s has owner-only account reads',
    name => {
      const owner = name.startsWith('public_user_') ? 'user_id' : 'id';
      const rules = table(name);
      expect(rules.select_permissions).toHaveLength(1);
      const [read] = rules.select_permissions;
      expect(read.role).toBe('user');
      expect(read.permission.filter).toEqual({ [owner]: { _eq: session } });
      for (const operation of ['update_permissions', 'delete_permissions']) {
        for (const rule of rules[operation] ?? []) {
          expect(rule.permission.filter).toEqual({ [owner]: { _eq: session } });
          expect(rule.permission.columns ?? []).not.toContain(owner);
        }
      }
    }
  );

  test.each(['public_user_consents', 'public_user_app_state'])('%s sets ownership on insert', name => {
    const [insert] = table(name).insert_permissions;
    expect(insert.permission.set.user_id).toBe(session);
    expect(insert.permission.columns).not.toContain('user_id');
  });

  test('profiles cannot set their own paid tier', () => {
    const rules = table('public_profiles');
    expect(rules.insert_permissions[0].permission.check.id._eq).toBe(session);
    for (const rule of [...rules.insert_permissions, ...rules.update_permissions]) {
      expect(rule.permission.columns).not.toContain('plan_tier');
    }
  });
});
