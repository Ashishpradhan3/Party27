import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type CheckInStatus = 'pending' | 'partial' | 'completed' | 'over_limit';

export interface StoredGuest {
  passId: string;
  guestName: string;
  familyName: string;
  memberCount: number;
  kidsCount: number;
  empCode: string;
  department: string;
  memberNames: string[];
  kidNames: string[];
  foodPreference: 'Veg' | 'Non-Veg' | 'Both' | 'Jain';
  phone: string;
  note: string;
  checkedIn: boolean;
  checkedInAt: string | null;
  checkedInCount: number;
  extraGuestsCount: number;
  checkinStatus: CheckInStatus;
  lastCheckinAt: string | null;
  checkedInNames: string[];
  syncedToGoogle: boolean;
  source: 'web_form' | 'google_form' | 'host_manual';
  createdAt: string;
}

export interface ClaimedAdminRecord {
  adminId: string;
  salt: string;
  passwordHash: string;
}

interface SupabaseGuestRow {
  pass_id: string;
  guest_name: string;
  family_name: string;
  member_count: number;
  kids_count: number;
  emp_code: string;
  department: string;
  member_names: string[] | null;
  kid_names: string[] | null;
  food_preference: string;
  phone: string;
  note: string;
  checked_in: boolean;
  checked_in_at: string | null;
  checked_in_count?: number | null;
  extra_guests_count?: number | null;
  checkin_status?: string | null;
  last_checkin_at?: string | null;
  checked_in_names?: string[] | null;
  source: string;
  created_at: string;
}

interface SupabaseAdminRow {
  id: string;
  admin_id: string;
  salt: string;
  password_hash: string;
}

const PASS_ID_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PASS_ID_REGEX = /^[A-Z0-9-]{6,32}$/;
const PROJECT_ID_REGEX = /^[a-z0-9]{10,40}$/;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '..', 'data');
const GUESTS_FILE = path.resolve(DATA_DIR, 'guests.json');
const GUESTS_TMP_FILE = path.resolve(DATA_DIR, 'guests.json.tmp');
const ADMIN_CONFIG_FILE = path.resolve(DATA_DIR, 'admin_config.json');
const ADMIN_CONFIG_TMP_FILE = path.resolve(DATA_DIR, 'admin_config.json.tmp');

if (
  !GUESTS_FILE.startsWith(DATA_DIR + path.sep) ||
  !GUESTS_TMP_FILE.startsWith(DATA_DIR + path.sep) ||
  !ADMIN_CONFIG_FILE.startsWith(DATA_DIR + path.sep) ||
  !ADMIN_CONFIG_TMP_FILE.startsWith(DATA_DIR + path.sep)
) {
  throw new Error('Invalid data storage path configuration.');
}

let cachedClient: SupabaseClient | null | undefined;
let localGuestsCache: StoredGuest[] | null = null;
let localClaimedAdmin: ClaimedAdminRecord | null = null;

function resolveSupabaseUrl(): string | null {
  const rawUrl = (process.env.SUPABASE_URL || '').trim();
  const rawProjectId = (process.env.SUPABASE_PROJECT_ID || '').trim().toLowerCase();

  let candidate = rawUrl;
  if (!candidate && rawProjectId && PROJECT_ID_REGEX.test(rawProjectId)) {
    candidate = `https://${rawProjectId}.supabase.co`;
  }
  if (!candidate) return null;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith('.supabase.co') && !host.endsWith('.supabase.in')) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function resolveSupabaseKey(): string | null {
  const candidates = [
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    process.env.SUPABASE_SECRET_KEY,
    process.env.SUPABASE_PUBLISHABLE_KEY,
    process.env.SUPABASE_ANON_KEY,
  ];
  for (const key of candidates) {
    const trimmed = (key || '').trim();
    if (trimmed) return trimmed;
  }
  return null;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(resolveSupabaseUrl() && resolveSupabaseKey());
}

function getSupabaseClient(): SupabaseClient | null {
  if (cachedClient !== undefined) return cachedClient;
  const url = resolveSupabaseUrl();
  const key = resolveSupabaseKey();
  if (!url || !key) {
    cachedClient = null;
    return null;
  }
  cachedClient = createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return cachedClient;
}

function translateSupabaseError(error: { code?: string; message?: string }): Error {
  const code = error.code || '';
  const msg = (error.message || '').toLowerCase();

  if (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  ) {
    return new Error(
      'Supabase table "public.guests" is not created yet. Open Supabase -> SQL Editor, run the SQL setup script, then retry.'
    );
  }
  if (code === '42501' || msg.includes('row-level security') || msg.includes('permission denied')) {
    return new Error(
      'Supabase Row Level Security blocked this request. Configure SUPABASE_SERVICE_ROLE_KEY in your server environment secrets.'
    );
  }
  return new Error('Database operation failed. Please verify your Supabase configuration and try again.');
}

function rowToGuest(row: SupabaseGuestRow): StoredGuest {
  const allowedFood = new Set(['Veg', 'Non-Veg', 'Both', 'Jain']);
  const food = allowedFood.has(row.food_preference)
    ? (row.food_preference as StoredGuest['foodPreference'])
    : 'Veg';
  const allowedSources = new Set(['web_form', 'google_form', 'host_manual']);
  const source = allowedSources.has(row.source)
    ? (row.source as StoredGuest['source'])
    : 'web_form';

  const memberCount = Number(row.member_count) || 1;
  const kidsCount = Number(row.kids_count) || 0;
  const totalRegistered = memberCount + kidsCount;
  const checkedIn = Boolean(row.checked_in);
  const rawCheckedInCount =
    row.checked_in_count !== null && row.checked_in_count !== undefined
      ? Number(row.checked_in_count)
      : checkedIn
        ? totalRegistered
        : 0;
  const extraGuestsCount =
    row.extra_guests_count !== null && row.extra_guests_count !== undefined
      ? Number(row.extra_guests_count)
      : Math.max(0, rawCheckedInCount - totalRegistered);

  const allowedStatuses = new Set(['pending', 'partial', 'completed', 'over_limit']);
  let checkinStatus: CheckInStatus = 'pending';
  if (row.checkin_status && allowedStatuses.has(row.checkin_status)) {
    checkinStatus = row.checkin_status as CheckInStatus;
  } else if (rawCheckedInCount > totalRegistered) {
    checkinStatus = 'over_limit';
  } else if (rawCheckedInCount === totalRegistered && totalRegistered > 0) {
    checkinStatus = 'completed';
  } else if (rawCheckedInCount > 0) {
    checkinStatus = 'partial';
  }

  return {
    passId: row.pass_id,
    guestName: row.guest_name,
    familyName: row.family_name,
    memberCount,
    kidsCount,
    empCode: row.emp_code || '',
    department: row.department || '',
    memberNames: Array.isArray(row.member_names) ? row.member_names : [],
    kidNames: Array.isArray(row.kid_names) ? row.kid_names : [],
    foodPreference: food,
    phone: row.phone || '',
    note: row.note || '',
    checkedIn,
    checkedInAt: row.checked_in_at || null,
    checkedInCount: rawCheckedInCount,
    extraGuestsCount,
    checkinStatus,
    lastCheckinAt: row.last_checkin_at || row.checked_in_at || null,
    checkedInNames: Array.isArray(row.checked_in_names) ? row.checked_in_names : [],
    syncedToGoogle: false,
    source,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

function loadLocalGuests(): StoredGuest[] {
  if (localGuestsCache) return localGuestsCache;
  try {
    if (fs.existsSync(GUESTS_FILE)) {
      const raw = fs.readFileSync(GUESTS_FILE, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        localGuestsCache = parsed as StoredGuest[];
        return localGuestsCache;
      }
    }
  } catch {
    // Fall back to empty in-memory array on read-only environments
  }
  localGuestsCache = [];
  return localGuestsCache;
}

function saveLocalGuests(guests: StoredGuest[]): void {
  localGuestsCache = guests;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(GUESTS_TMP_FILE, JSON.stringify(guests, null, 2), 'utf8');
    fs.renameSync(GUESTS_TMP_FILE, GUESTS_FILE);
  } catch {
    // Serverless read-only filesystems keep in-memory state until Supabase secrets are set
  }
}

export function normalizePassId(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
}

function generateServerPassId(): string {
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < bytes.length; i += 1) {
    suffix += PASS_ID_CHARS[bytes[i] % PASS_ID_CHARS.length];
  }
  return `NY27-${suffix}`;
}

function sanitizeStringArray(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  const clean: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') {
      const trimmed = item.trim().slice(0, maxLen);
      if (trimmed) clean.push(trimmed);
    }
    if (clean.length >= maxItems) break;
  }
  return clean;
}

export function toPublicPass(guest: StoredGuest) {
  return {
    passId: guest.passId,
    guestName: guest.guestName,
    familyName: guest.familyName,
    memberCount: guest.memberCount,
    kidsCount: guest.kidsCount,
    empCode: guest.empCode,
    department: guest.department,
    memberNames: guest.memberNames,
    kidNames: guest.kidNames,
    foodPreference: guest.foodPreference,
    checkedIn: guest.checkedIn,
    checkedInAt: guest.checkedInAt,
    checkedInCount: guest.checkedInCount,
    extraGuestsCount: guest.extraGuestsCount,
    checkinStatus: guest.checkinStatus,
    lastCheckinAt: guest.lastCheckinAt,
    checkedInNames: guest.checkedInNames,
    syncedToGoogle: guest.syncedToGoogle,
    source: guest.source,
    createdAt: guest.createdAt,
  };
}

export async function createGuestRecord(body: Record<string, unknown>): Promise<StoredGuest> {
  const guestName = typeof body.guestName === 'string' ? body.guestName.trim().slice(0, 80) : '';
  if (!guestName) {
    throw new Error('Full Name is required.');
  }

  const familyName =
    typeof body.familyName === 'string' && body.familyName.trim()
      ? body.familyName.trim().slice(0, 80)
      : guestName;
  const rawMembers = Number(body.memberCount);
  const memberCount = Number.isFinite(rawMembers)
    ? Math.max(1, Math.min(20, Math.round(rawMembers)))
    : 1;
  const rawKids = Number(body.kidsCount ?? 0);
  const kidsCount = Number.isFinite(rawKids) ? Math.max(0, Math.min(15, Math.round(rawKids))) : 0;
  const empCode = typeof body.empCode === 'string' ? body.empCode.trim().slice(0, 40) : '';
  const department = typeof body.department === 'string' ? body.department.trim().slice(0, 80) : '';
  const memberNames = sanitizeStringArray(body.memberNames, 20, 80);
  const kidNames = sanitizeStringArray(body.kidNames, 15, 80);
  const allowedFood = new Set(['Veg', 'Non-Veg', 'Both', 'Jain']);
  const foodPreference = (
    typeof body.foodPreference === 'string' && allowedFood.has(body.foodPreference)
      ? body.foodPreference
      : 'Veg'
  ) as StoredGuest['foodPreference'];
  const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 25) : '';
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';

  const client = getSupabaseClient();
  if (client) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const passId = generateServerPassId();
      const nowIso = new Date().toISOString();
      const { data, error } = await client
        .from('guests')
        .insert({
          pass_id: passId,
          guest_name: guestName,
          family_name: familyName,
          member_count: memberCount,
          kids_count: kidsCount,
          emp_code: empCode,
          department,
          member_names: memberNames,
          kid_names: kidNames,
          food_preference: foodPreference,
          phone,
          note,
          checked_in: false,
          checked_in_at: null,
          checked_in_count: 0,
          extra_guests_count: 0,
          checkin_status: 'pending',
          last_checkin_at: null,
          checked_in_names: [],
          source: 'web_form',
          created_at: nowIso,
        })
        .select('*')
        .single<SupabaseGuestRow>();

      if (!error && data) {
        return rowToGuest(data);
      }
      if (error?.code === '23505') {
        continue;
      }
      if (error) {
        console.error('Supabase insert guest failed:', error.code || error.message);
        throw translateSupabaseError(error);
      }
    }
    throw new Error('Could not generate a unique Pass ID. Please try again.');
  }

  const guests = loadLocalGuests();
  let passId = generateServerPassId();
  while (guests.some((g) => g.passId === passId)) {
    passId = generateServerPassId();
  }

  const newRecord: StoredGuest = {
    passId,
    guestName,
    familyName,
    memberCount,
    kidsCount,
    empCode,
    department,
    memberNames,
    kidNames,
    foodPreference,
    phone,
    note,
    checkedIn: false,
    checkedInAt: null,
    checkedInCount: 0,
    extraGuestsCount: 0,
    checkinStatus: 'pending',
    lastCheckinAt: null,
    checkedInNames: [],
    syncedToGoogle: false,
    source: 'web_form',
    createdAt: new Date().toISOString(),
  };

  saveLocalGuests([newRecord, ...guests]);
  return newRecord;
}

export async function findGuestByPassId(rawPassId: string): Promise<StoredGuest | null> {
  const normalized = normalizePassId(rawPassId);
  if (!PASS_ID_REGEX.test(normalized)) return null;

  const client = getSupabaseClient();
  if (client) {
    const { data, error } = await client
      .from('guests')
      .select('*')
      .eq('pass_id', normalized)
      .maybeSingle<SupabaseGuestRow>();

    if (error) {
      console.error('Supabase fetch pass failed:', error.code || error.message);
      throw translateSupabaseError(error);
    }
    return data ? rowToGuest(data) : null;
  }

  const guests = loadLocalGuests();
  return guests.find((g) => g.passId === normalized) ?? null;
}

export async function listAllGuests(): Promise<StoredGuest[]> {
  const client = getSupabaseClient();
  if (client) {
    const { data, error } = await client
      .from('guests')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(1000)
      .returns<SupabaseGuestRow[]>();

    if (error) {
      console.error('Supabase list guests failed:', error.code || error.message);
      throw translateSupabaseError(error);
    }
    return (data || []).map(rowToGuest);
  }

  return [...loadLocalGuests()];
}

export interface CheckInUpdateOptions {
  checkedIn: boolean;
  enteringCount?: number;
  selectedNames?: string[];
  reset?: boolean;
}

export async function updateGuestCheckIn(
  rawPassId: string,
  options: boolean | CheckInUpdateOptions
): Promise<StoredGuest | null> {
  const normalized = normalizePassId(rawPassId);
  if (!PASS_ID_REGEX.test(normalized)) return null;

  const existing = await findGuestByPassId(normalized);
  if (!existing) return null;

  const opts: CheckInUpdateOptions =
    typeof options === 'boolean' ? { checkedIn: options } : options;

  const totalRegistered = (existing.memberCount || 1) + (existing.kidsCount || 0);
  const nowIso = new Date().toISOString();

  let newCheckedIn = false;
  let newCheckedInAt: string | null = null;
  let newCheckedInCount = 0;
  let newExtraGuestsCount = 0;
  let newStatus: CheckInStatus = 'pending';
  let newLastCheckinAt: string | null = null;
  let newCheckedInNames: string[] = [];

  if (!opts.checkedIn || opts.reset) {
    // Reset / Undo Check-In
    newCheckedIn = false;
    newCheckedInAt = null;
    newCheckedInCount = 0;
    newExtraGuestsCount = 0;
    newStatus = 'pending';
    newLastCheckinAt = null;
    newCheckedInNames = [];
  } else {
    const increment =
      opts.enteringCount !== undefined && Number.isFinite(Number(opts.enteringCount))
        ? Math.max(1, Math.min(50, Math.round(Number(opts.enteringCount))))
        : totalRegistered;

    const prevCount = existing.checkedInCount || 0;
    newCheckedInCount = prevCount + increment;
    newExtraGuestsCount = Math.max(0, newCheckedInCount - totalRegistered);

    if (newCheckedInCount > totalRegistered) {
      newStatus = 'over_limit';
    } else if (newCheckedInCount === totalRegistered) {
      newStatus = 'completed';
    } else {
      newStatus = 'partial';
    }

    newCheckedIn = newCheckedInCount > 0;
    newCheckedInAt = existing.checkedInAt || nowIso;
    newLastCheckinAt = nowIso;

    const incomingNames = sanitizeStringArray(opts.selectedNames, 35, 80);
    newCheckedInNames = Array.from(new Set([...(existing.checkedInNames || []), ...incomingNames]));
  }

  const client = getSupabaseClient();
  if (client) {
    const { data, error } = await client
      .from('guests')
      .update({
        checked_in: newCheckedIn,
        checked_in_at: newCheckedInAt,
        checked_in_count: newCheckedInCount,
        extra_guests_count: newExtraGuestsCount,
        checkin_status: newStatus,
        last_checkin_at: newLastCheckinAt,
        checked_in_names: newCheckedInNames,
      })
      .eq('pass_id', normalized)
      .select('*')
      .maybeSingle<SupabaseGuestRow>();

    if (error) {
      console.error('Supabase update check-in failed:', error.code || error.message);
      throw translateSupabaseError(error);
    }
    return data ? rowToGuest(data) : null;
  }

  const guests = loadLocalGuests();
  const idx = guests.findIndex((g) => g.passId === normalized);
  if (idx === -1) return null;

  const updated: StoredGuest = {
    ...guests[idx],
    checkedIn: newCheckedIn,
    checkedInAt: newCheckedInAt,
    checkedInCount: newCheckedInCount,
    extraGuestsCount: newExtraGuestsCount,
    checkinStatus: newStatus,
    lastCheckinAt: newLastCheckinAt,
    checkedInNames: newCheckedInNames,
  };
  const next = [...guests];
  next[idx] = updated;
  saveLocalGuests(next);
  return updated;
}

export async function deleteGuestByPassId(rawPassId: string): Promise<boolean> {
  const normalized = normalizePassId(rawPassId);
  if (!PASS_ID_REGEX.test(normalized)) return false;

  const client = getSupabaseClient();
  if (client) {
    const { data, error } = await client
      .from('guests')
      .delete()
      .eq('pass_id', normalized)
      .select('pass_id');

    if (error) {
      console.error('Supabase delete guest failed:', error.code || error.message);
      throw translateSupabaseError(error);
    }
    return Array.isArray(data) && data.length > 0;
  }

  const guests = loadLocalGuests();
  const next = guests.filter((g) => g.passId !== normalized);
  if (next.length === guests.length) return false;
  saveLocalGuests(next);
  return true;
}

function loadLocalClaimedAdmin(): ClaimedAdminRecord | null {
  if (localClaimedAdmin) return localClaimedAdmin;
  try {
    if (fs.existsSync(ADMIN_CONFIG_FILE)) {
      const raw = fs.readFileSync(ADMIN_CONFIG_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<ClaimedAdminRecord>;
      if (
        typeof parsed.adminId === 'string' &&
        typeof parsed.salt === 'string' &&
        typeof parsed.passwordHash === 'string' &&
        parsed.adminId &&
        parsed.salt &&
        parsed.passwordHash
      ) {
        localClaimedAdmin = {
          adminId: parsed.adminId,
          salt: parsed.salt,
          passwordHash: parsed.passwordHash,
        };
        return localClaimedAdmin;
      }
    }
  } catch {
    // Ignore read errors on read-only serverless filesystems
  }
  return null;
}

function saveLocalClaimedAdmin(record: ClaimedAdminRecord): void {
  localClaimedAdmin = record;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(
      ADMIN_CONFIG_TMP_FILE,
      JSON.stringify(
        {
          adminId: record.adminId,
          salt: record.salt,
          passwordHash: record.passwordHash,
        },
        null,
        2
      ),
      'utf8'
    );
    fs.renameSync(ADMIN_CONFIG_TMP_FILE, ADMIN_CONFIG_FILE);
  } catch {
    // Read-only serverless environments rely on Supabase admin_config or HOST_ADMIN_PASSWORD env var
  }
}

export async function loadClaimedAdminRecord(): Promise<ClaimedAdminRecord | null> {
  const client = getSupabaseClient();
  if (client) {
    try {
      const { data, error } = await client
        .from('admin_config')
        .select('id, admin_id, salt, password_hash')
        .eq('id', 'primary')
        .maybeSingle<SupabaseAdminRow>();

      if (!error && data) {
        return {
          adminId: data.admin_id,
          salt: data.salt,
          passwordHash: data.password_hash,
        };
      }
    } catch {
      // Fall back to local store if admin_config table is not created yet
    }
  }
  return loadLocalClaimedAdmin();
}

export async function saveClaimedAdminRecord(record: ClaimedAdminRecord): Promise<void> {
  saveLocalClaimedAdmin(record);
  const client = getSupabaseClient();
  if (client) {
    try {
      await client.from('admin_config').upsert(
        {
          id: 'primary',
          admin_id: record.adminId,
          salt: record.salt,
          password_hash: record.passwordHash,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );
    } catch {
      // Keep local hashed fallback if admin_config table is not created yet
    }
  }
}
