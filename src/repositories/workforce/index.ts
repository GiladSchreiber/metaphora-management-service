import { getSupabase } from '../../lib/supabase'
import { MockAuthGateway, MockWorkforceRepository } from './mock'
import { SupabaseAuthGateway, SupabaseWorkforceRepository } from './supabase'
import type { AuthGateway, WorkforceRepository } from './types'

const supabase = getSupabase()

export const auth: AuthGateway = supabase ? new SupabaseAuthGateway(supabase) : new MockAuthGateway()

export const workforceRepo: WorkforceRepository = supabase
  ? new SupabaseWorkforceRepository(supabase)
  : new MockWorkforceRepository()
