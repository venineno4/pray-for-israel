import { NextResponse, NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  PRAYER_DURATION_MS as PRAYER_DURATION_MS_BY_TYPE,
  MAX_PRAYER_DURATION_MS,
  normalizePrayerType,
  getRowExpiry,
  isMissingColumnError,
  validateParticipantCount,
  MIN_GROUP_PARTICIPANTS,
  MAX_PARTICIPANTS,
} from '@/utils/livePrayers';
import { GROUP_COOLDOWN_MS, groupCooldownMessage } from '@/utils/groupCooldown';

// --- In-memory sliding window rate limiter (DDoS guard only) ---
// Relaxed threshold: allows large crowds on shared Wi-Fi (e.g., church networks).
const MAX_REQUESTS = 60;
const WINDOW_MS = 10_000; // 10 seconds
const ipLog = new Map<string, number[]>();

// Individual prayer session duration in milliseconds (must match frontend: 10 minutes).
// Group prayers last 30 minutes (see src/utils/livePrayers.ts).
const PRAYER_DURATION_MS = PRAYER_DURATION_MS_BY_TYPE.individual;

// Periodic cleanup to prevent memory leaks on long-running instances
setInterval(() => {
  const now = Date.now();
  ipLog.forEach((timestamps, ip) => {
    const valid = timestamps.filter(t => now - t < WINDOW_MS);
    if (valid.length === 0) {
      ipLog.delete(ip);
    } else {
      ipLog.set(ip, valid);
    }
  });
}, 60_000);

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const timestamps = ipLog.get(ip) || [];
  const valid = timestamps.filter(t => now - t < WINDOW_MS);
  if (valid.length >= MAX_REQUESTS) {
    ipLog.set(ip, valid);
    return true;
  }
  valid.push(now);
  ipLog.set(ip, valid);
  return false;
}

// Server-side Supabase client — lazy initialized to avoid build-time env var errors
let _supabase: ReturnType<typeof createClient> | null = null;
function getSupabase() {
  if (!_supabase) {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
    _supabase = createClient(supabaseUrl, supabaseKey);
  }
  return _supabase;
}

// --- Group prayer cooldown: one group prayer per user_id every 30 minutes ---
// Enforced here (DB lookup by user_id, regardless of is_active + an HttpOnly cookie as a
// secondary guard) and in the database by the BEFORE INSERT trigger
// `trg_enforce_group_prayer_rules` (raises P0001), see supabase/migrations.
const GROUP_COOLDOWN_COOKIE = 'pfi_group_cooldown';

function cooldownResponse(until: number) {
  const now = Date.now();
  const retryAfterSec = Math.max(1, Math.ceil((until - now) / 1000));
  return NextResponse.json(
    {
      success: false,
      code: 'group_cooldown',
      error: groupCooldownMessage(until, now),
      retry_after_sec: retryAfterSec,
      cooldown_until: new Date(until).toISOString(),
    },
    { status: 429, headers: { 'Retry-After': String(retryAfterSec) } }
  );
}

/** End of the running group cooldown for this user (latest group row in the last 30 min), or null. */
async function findGroupCooldownUntil(userId: string): Promise<{ until: number | null; error: unknown }> {
  const since = new Date(Date.now() - GROUP_COOLDOWN_MS).toISOString();
  const { data, error } = await getSupabase()
    .from('prayers')
    .select('started_at')
    .eq('user_id', userId)
    .eq('prayer_type', 'group')
    .gte('started_at', since)
    .order('started_at', { ascending: false })
    .limit(1);
  if (error) return { until: null, error };
  const startedAt = (data as any[] | null)?.[0]?.started_at;
  const started = startedAt ? Date.parse(startedAt) : NaN;
  if (isNaN(started)) return { until: null, error: null };
  const until = started + GROUP_COOLDOWN_MS;
  return { until: until > Date.now() ? until : null, error: null };
}

export async function POST(req: NextRequest) {
  try {
    // Extract real client IP
    const forwardedFor = req.headers.get('x-forwarded-for');
    const realIp = req.headers.get('x-real-ip');
    const cfIp = req.headers.get('cf-connecting-ip');
    const clientIp = forwardedFor ? forwardedFor.split(',')[0].trim() : (realIp || cfIp || req.ip || 'unknown');

    // IP rate limit check (DDoS guard — high threshold)
    if (isRateLimited(clientIp)) {
      console.warn(`[Rate Limit] Blocked prayer submission from IP: ${clientIp}`);
      return NextResponse.json(
        { success: false, error: 'Too many requests. Please wait before praying again.' },
        { status: 429 }
      );
    }

    const body = await req.json();
    const { session_id, user_id, country, real_country } = body;
    // Missing/unknown prayer_type → 'individual' (older clients keep working unchanged)
    const prayerType = normalizePrayerType(body.prayer_type);
    const durationMs = PRAYER_DURATION_MS_BY_TYPE[prayerType];
    // Individual → always 1; group → an integer 2..10 ("10+" is sent as 10), otherwise 400
    const participantCount = validateParticipantCount(prayerType, body.participant_count);

    // Basic validation
    if (!session_id || !user_id || !country) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields' },
        { status: 400 }
      );
    }
    if (participantCount === null) {
      return NextResponse.json(
        { success: false, error: `participant_count must be an integer between ${MIN_GROUP_PARTICIPANTS} and ${MAX_PARTICIPANTS} for group prayers` },
        { status: 400 }
      );
    }

    // --- Group cooldown (30 min per user_id, also after an early stop) ---
    if (prayerType === 'group') {
      // a) Secondary guard: HttpOnly cookie (may be missing / blocked in cross-site iframes —
      //    its absence never blocks a start).
      const cookieUntil = Number(req.cookies.get(GROUP_COOLDOWN_COOKIE)?.value);
      if (Number.isFinite(cookieUntil) && cookieUntil > Date.now() && cookieUntil <= Date.now() + GROUP_COOLDOWN_MS) {
        console.warn(`[Pray API] Group cooldown (cookie) for user_id: ${user_id}`);
        return cooldownResponse(cookieUntil);
      }
      // b) Primary: any group row of this user_id started in the last 30 min (is_active true OR false)
      const { until, error: cooldownError } = await findGroupCooldownUntil(user_id);
      if (cooldownError) {
        console.error('[Pray API] Group cooldown check error:', cooldownError);
        // Don't block on query errors — the DB trigger still enforces the rule
      } else if (until) {
        console.warn(`[Pray API] Group cooldown (db) for user_id: ${user_id}`);
        return cooldownResponse(until);
      }
    }

    // --- Time-based concurrent session check (primary bot defense) ---
    // Only block if user_id has an ACTIVE session that has NOT EXPIRED yet
    // (10 min for individual, 30 min for group prayers).
    // Stale/expired sessions are ignored — they are "dead" tabs.
    const lookBack = new Date(Date.now() - MAX_PRAYER_DURATION_MS).toISOString();
    const runCheck = (legacy: boolean) =>
      getSupabase()
        .from('prayers')
        .select(legacy ? 'session_id, started_at' : 'session_id, started_at, prayer_type, expires_at')
        .eq('user_id', user_id)
        .eq('is_active', true)
        .gte('started_at', legacy ? new Date(Date.now() - PRAYER_DURATION_MS).toISOString() : lookBack)
        .limit(5);

    let legacySchema = false;
    let { data: userSessions, error: checkError } = await runCheck(false);
    if (checkError && isMissingColumnError(checkError)) {
      legacySchema = true;
      ({ data: userSessions, error: checkError } = await runCheck(true));
    }

    const now = Date.now();
    const activeSession = (userSessions as any[] | null)?.find((row) => getRowExpiry(row) > now);

    if (checkError) {
      console.error('[Pray API] Active session check error:', checkError);
      // Don't block on query errors — fall through to insert
    } else if (activeSession) {
      console.warn(`[Pray API] Blocked concurrent session for user_id: ${user_id}, existing session: ${(activeSession as any).session_id}`);
      return NextResponse.json(
        { success: false, error: 'You already have an active prayer session.' },
        { status: 429 }
      );
    }

    // Insert into Supabase — accept country exactly as sent from frontend
    const baseRow = {
      session_id,
      user_id,
      country,
      real_country: real_country || '',
      is_active: true,
    };
    // Tiered rows: full schema → without participant_count → legacy (DB not migrated yet,
    // see supabase/migrations) — prayers are always accepted.
    const typedRow = { ...baseRow, prayer_type: prayerType, expires_at: new Date(Date.now() + durationMs).toISOString() };
    const rowVariants = [{ ...typedRow, participant_count: participantCount }, typedRow, baseRow];
    let level = legacySchema ? rowVariants.length - 1 : 0;
    const insertRow = (lvl: number) =>
      getSupabase()
        .from('prayers')
        .insert([rowVariants[lvl]] as any);

    let { error } = await insertRow(level);
    while (error && level < rowVariants.length - 1 && isMissingColumnError(error)) {
      level += 1;
      console.warn(`[Pray API] column missing — retrying insert with fallback row (level ${level})`);
      ({ error } = await insertRow(level));
    }

    if (error && (error as any).code === 'P0001') {
      // Raised by the DB trigger trg_enforce_group_prayer_rules (group cooldown) → clean 429
      console.warn(`[Pray API] Group cooldown (db trigger) for user_id: ${user_id}`);
      const { until } = await findGroupCooldownUntil(user_id);
      return cooldownResponse(until ?? Date.now() + GROUP_COOLDOWN_MS);
    }

    if (error) {
      console.error('[Pray API] Supabase insert error:', error);
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    console.log(`[Pray API] Prayer submitted from IP: ${clientIp}, user: ${user_id}, country: ${country}, type: ${prayerType}, participants: ${participantCount}`);

    if (prayerType === 'group') {
      const cooldownUntil = Date.now() + GROUP_COOLDOWN_MS;
      const res = NextResponse.json({
        success: true,
        prayer_type: prayerType,
        participant_count: participantCount,
        cooldown_until: new Date(cooldownUntil).toISOString(),
      });
      // SameSite=None; Secure; Partitioned → also stored inside cross-site iframes where allowed (CHIPS)
      res.headers.append(
        'Set-Cookie',
        `${GROUP_COOLDOWN_COOKIE}=${cooldownUntil}; Max-Age=${GROUP_COOLDOWN_MS / 1000}; Path=/api; HttpOnly; Secure; SameSite=None; Partitioned`
      );
      return res;
    }

    return NextResponse.json({ success: true, prayer_type: prayerType, participant_count: participantCount });

  } catch (err) {
    console.error('[Pray API] Internal error:', err);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}

