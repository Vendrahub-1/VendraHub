import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

const url = process.env.SUPABASE_TEST_URL;
const key = process.env.SUPABASE_TEST_ANON_KEY;
const enabled = Boolean(url && key);

describe.skipIf(!enabled)('Supabase isolated test project (read-only)', () => {
  it('can read the store_settings test fixture without mutating data', async () => {
    const supabase = createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await supabase.from('store_settings').select('id').limit(1);
    expect(error).toBeNull();
    expect(data).not.toBeNull();
  });
});
