import { NextResponse, NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { createHmac } from 'node:crypto';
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
import { resolveCountryFromIso2 } from '@/utils/resolveCountry';

// --- In-memory sliding window rate limiter (DDoS guard only) ---
// Relaxed threshold: allows large crowds on shared Wi-Fi (e.g., church networks).
const MAX_REQUESTS = 60;
const WINDOW_MS = 10_000; // 10 seconds
const ipLog = new Map<string, number[]>();

// Individual prayer session duration in milliseconds (must match frontend: 10 minutes).
// Group prayers last 30 minutes (see src/utils/livePrayers.ts).
const PRAYER_DURATION_MS = PRAYER_DURATION_MS_BY_TYPE.individual;

// Individual-prayer spam filter per network (ip_hash): at most N starts per window.
// Deliberately NOT a 30-min block, so several people on one shared Wi-Fi can each pray.
const INDIVIDUAL_IP_LIMIT = 10;
const INDIVIDUAL_IP_WINDOW_MS = 10 * 60 * 1000;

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

// --- IP hash (never store raw IPs): HMAC-SHA256 with a server-side secret ---
let warnedNoIpSecret = false;
function hashIp(ip: string): string | null {
  if (!ip || ip === 'unknown') return null;
  const secret = process.env.IP_HASH_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) {
    // Without a secret the hash of an IPv4 address would be brute-forceable → don't store one.
    if (!warnedNoIpSecret) {
      console.warn('[Pray API] IP_HASH_SALT / SUPABASE_SERVICE_ROLE_KEY not set — ip_hash disabled');
      warnedNoIpSecret = true;
    }
    return null;
  }
  return createHmac('sha256', secret).update(ip).digest('hex');
}

// --- Group prayer cooldown: one group prayer per user_id / network (ip_hash) every 30 minutes ---
// Enforced here (DB lookup by user_id AND ip_hash, regardless of is_active + an HttpOnly cookie
// as a secondary guard) and in the database by the BEFORE INSERT trigger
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

/** Latest group prayer start for one identifier (user_id or ip_hash) in the last 30 min. */
async function latestGroupStart(column: 'user_id' | 'ip_hash', value: string): Promise<{ started: number | null; error: unknown }> {
  const since = new Date(Date.now() - GROUP_COOLDOWN_MS).toISOString();
  const { data, error } = await getSupabase()
    .from('prayers')
    .select('started_at')
    .eq(column, value)
    .eq('prayer_type', 'group')
    .gte('started_at', since)
    .order('started_at', { ascending: false })
    .limit(1);
  if (error) return { started: null, error };
  const startedAt = (data as any[] | null)?.[0]?.started_at;
  const started = startedAt ? Date.parse(startedAt) : NaN;
  return { started: isNaN(started) ? null : started, error: null };
}

/**
 * End of the running group cooldown for this device (user_id) or network (ip_hash), or null.
 * Two separate equality queries (no string-built OR filter → no filter injection via user_id).
 */
async function findGroupCooldownUntil(userId: string, ipHash: string | null): Promise<{ until: number | null; error: unknown }> {
  const checks = [latestGroupStart('user_id', userId)];
  if (ipHash) checks.push(latestGroupStart('ip_hash', ipHash));
  const results = await Promise.all(checks);
  const error = results.find((r) => r.error)?.error ?? null;
  const latest = Math.max(...results.map((r) => r.started ?? 0));
  const until = latest ? latest + GROUP_COOLDOWN_MS : 0;
  return { until: until > Date.now() ? until : null, error };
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
    // NOTE: any client-sent `country` / `real_country` is ignored — the country is resolved
    // server-side from the IP (Vercel's x-vercel-ip-country header).
    const { session_id, user_id } = body;
    // Missing/unknown prayer_type → 'individual' (older clients keep working unchanged)
    const prayerType = normalizePrayerType(body.prayer_type);
    const durationMs = PRAYER_DURATION_MS_BY_TYPE[prayerType];
    // Individual → always 1; group → an integer 2..10 ("10+" is sent as 10), otherwise 400
    const participantCount = validateParticipantCount(prayerType, body.participant_count);

    // Basic validation
    if (!session_id || !user_id) {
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

    // Server-side country: IL/PS → "Israel"; other ISO-2 → map name; unknown → null (prod)
    const { country, realCountry } = resolveCountryFromIso2(
      req.headers.get('x-vercel-ip-country'),
      process.env.NODE_ENV === 'production'
    );
    const ipHash = hashIp(clientIp);

    if (prayerType === 'group') {
      // --- Group cooldown (30 min per user_id OR network, also after an early stop) ---
      // a) Secondary guard: HttpOnly cookie (may be missing / blocked in cross-site iframes —
      //    its absence never blocks a start).
      const cookieUntil = Number(req.cookies.get(GROUP_COOLDOWN_COOKIE)?.value);
      if (Number.isFinite(cookieUntil) && cookieUntil > Date.now() && cookieUntil <= Date.now() + GROUP_COOLDOWN_MS) {
        console.warn(`[Pray API] Group cooldown (cookie) for user_id: ${user_id}`);
        return cooldownResponse(cookieUntil);
      }
      // b) Primary: any group row of this user_id OR ip_hash started in the last 30 min
      //    (is_active true OR false) — also catches incognito windows on the same network.
      const { until, error: cooldownError } = await findGroupCooldownUntil(user_id, ipHash);
      if (cooldownError) {
        console.error('[Pray API] Group cooldown check error:', cooldownError);
        // Don't block on query errors — the DB trigger still enforces the rule
      }
      if (until) {
        console.warn(`[Pray API] Group cooldown (db) for user_id: ${user_id}`);
        return cooldownResponse(until);
      }
    } else if (ipHash) {
      // --- Individual spam filter: max N starts per network per 10 min (no 30-min block) ---
      const { count, error: spamError } = await getSupabase()
        .from('prayers')
        .select('id', { count: 'exact', head: true })
        .eq('ip_hash', ipHash)
        .eq('prayer_type', 'individual')
        .gte('started_at', new Date(Date.now() - INDIVIDUAL_IP_WINDOW_MS).toISOString());
      if (spamError) {
        if (!isMissingColumnError(spamError)) console.error('[Pray API] Individual spam check error:', spamError);
      } else if ((count ?? 0) >= INDIVIDUAL_IP_LIMIT) {
        console.warn(`[Pray API] Individual spam filter hit (${count} in 10 min)`);
        return NextResponse.json(
          {
            success: false,
            code: 'ip_rate_limit',
            error: 'Too many prayers were started from this network. Please try again in a few minutes.',
            retry_after_sec: INDIVIDUAL_IP_WINDOW_MS / 1000,
          },
          { status: 429, headers: { 'Retry-After': String(INDIVIDUAL_IP_WINDOW_MS / 1000) } }
        );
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

    // Insert into Supabase — country resolved server-side (null = unknown: counts in the
    // global total but lights no country)
    let storedCountry: string | null = country;
    const buildVariants = () => {
      const baseRow = {
        session_id,
        user_id,
        country: storedCountry,
        real_country: realCountry,
        is_active: true,
      };
      // Tiered rows: full schema → without ip_hash → without participant_count → legacy
      // (DB not migrated yet, see supabase/migrations) — prayers are always accepted.
      const typedRow = { ...baseRow, prayer_type: prayerType, expires_at: new Date(Date.now() + durationMs).toISOString() };
      const countedRow = { ...typedRow, participant_count: participantCount };
      return [{ ...countedRow, ip_hash: ipHash }, countedRow, typedRow, baseRow];
    };
    let rowVariants = buildVariants();
    let level = legacySchema ? rowVariants.length - 1 : 0;
    const insertRow = (lvl: number) =>
      getSupabase()
        .from('prayers')
        .insert([rowVariants[lvl]] as any);

    let { error } = await insertRow(level);
    for (let guard = 0; error && guard < 6; guard++) {
      if (level < rowVariants.length - 1 && isMissingColumnError(error)) {
        level += 1;
        console.warn(`[Pray API] column missing — retrying insert with fallback row (level ${level})`);
      } else if ((error as any).code === '23502' && storedCountry === null) {
        // `country` is NOT NULL in this database → store '' (also "unknown" for the stats)
        storedCountry = '';
        rowVariants = buildVariants();
      } else {
        break;
      }
      ({ error } = await insertRow(level));
    }

    if (error && (error as any).code === 'P0001') {
      // Raised by the DB trigger trg_enforce_group_prayer_rules (group cooldown) → clean 429
      console.warn(`[Pray API] Group cooldown (db trigger) for user_id: ${user_id}`);
      const { until } = await findGroupCooldownUntil(user_id, ipHash);
      return cooldownResponse(until ?? Date.now() + GROUP_COOLDOWN_MS);
    }

    if (error) {
      console.error('[Pray API] Supabase insert error:', error);
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    console.log(`[Pray API] Prayer submitted from IP: ${clientIp}, user: ${user_id}, country: ${country ?? '(unknown)'} [${realCountry || '--'}], type: ${prayerType}, participants: ${participantCount}`);

    if (prayerType === 'group') {
      const cooldownUntil = Date.now() + GROUP_COOLDOWN_MS;
      const res = NextResponse.json({
        success: true,
        country,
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

    return NextResponse.json({ success: true, country, prayer_type: prayerType, participant_count: participantCount });

  } catch (err) {
    console.error('[Pray API] Internal error:', err);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
