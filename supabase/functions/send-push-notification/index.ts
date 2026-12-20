import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "https://esm.sh/web-push@3.6.6";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

const recentPushDedupCache = new Map<string, number>();
const DEDUP_TTL_MS = 30_000;

function isRecentlyPushed(key: string): boolean {
  const now = Date.now();
  // Prune expired entries occasionally
  if (recentPushDedupCache.size > 500) {
    for (const [k, ts] of recentPushDedupCache.entries()) {
      if (now - ts > DEDUP_TTL_MS) recentPushDedupCache.delete(k);
    }
  }
  const prev = recentPushDedupCache.get(key);
  if (prev && now - prev < DEDUP_TTL_MS) return true;
  recentPushDedupCache.set(key, now);
  return false;
}

function getPrefCategory(type?: string | null): "messages" | "grades" | "attendance" | "fees" | "system" {
  switch (type) {
    case "attendance_alert":
      return "attendance";
    case "new_grade":
    case "new_exam":
    case "exam_completed":
      return "grades";
    case "new_fee":
    case "fee_payment":
      return "fees";
    case "broadcast_message":
    case "teacher_message":
    case "conversation_new_message":
    case "conversation_admin_reply":
    case "class_chat_message":
      return "messages";
    default:
      return "system";
  }
}

// ─── Native Android FCM HTTP v1 Helpers ─────────────────────────────────────
function base64UrlEncode(data: Uint8Array | string): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const cleaned = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

async function getFcmAccessToken(serviceAccount: {
  client_email: string;
  private_key: string;
  token_uri?: string;
}): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSet = base64UrlEncode(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: serviceAccount.token_uri || "https://oauth2.googleapis.com/token",
    iat: nowSec,
    exp: nowSec + 3600,
  }));
  const unsigned = `${header}.${claimSet}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(serviceAccount.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned),
  );
  const jwt = `${unsigned}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch(serviceAccount.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`FCM OAuth token exchange failed (${tokenRes.status}): ${errText.slice(0, 180)}`);
  }
  const tokenJson = await tokenRes.json();
  return tokenJson.access_token;
}

async function sendFcmV1Message({
  projectId,
  accessToken,
  token,
  title,
  body,
  tag,
  data,
}: {
  projectId: string;
  accessToken: string;
  token: string;
  title: string;
  body: string;
  tag?: string | null;
  data: Record<string, string>;
}): Promise<{ ok: true } | { ok: false; statusCode: number; errorCode: string; message: string }> {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      message: {
        token,
        notification: { title, body },
        android: {
          priority: "HIGH",
          collapse_key: tag || undefined,
          notification: {
            sound: "default",
            channel_id: "default",
            tag: tag || undefined,
          },
        },
        data,
      },
    }),
  });

  if (res.ok) return { ok: true };
  let errJson: any = null;
  try { errJson = await res.json(); } catch { /* ignore */ }
  const errCode =
    errJson?.error?.details?.find?.((d: any) => d?.errorCode)?.errorCode ||
    errJson?.error?.status ||
    "";
  return {
    ok: false,
    statusCode: res.status,
    errorCode: String(errCode),
    message: String(errJson?.error?.message || res.statusText),
  };
}

/**
 * Edge Function: send-push-notification
 * ------------------------------------
 * Rel 1.1 — Reliability fixes for "sometimes delivered, sometimes not" on mobile:
 *
 *  [Fix #1]  Pass explicit `TTL` + `urgency` + `topic` to `sendNotification`.
 *           The browser's push vendor (FCM/UPNS) uses these to decide whether
 *           to wake the app from Doze / App-Standy buckets. Default TTL was
 *           ~4 weeks which caused silent drops for "fresh" messages; we now
 *           use 24h for urgent stuff and 1h for time-sensitive messages so
 *           the vendor delivers them NOW.
 *
 *  [Fix #2]  Distinguish PERMANENT failures (unsubscribe the endpoint) from
 *            TEMPORARY failures (keep endpoint, return 503 so the caller can
 *            retry). web-push rejects with `statusCode` on permanent errors
 *            but on timeouts / network blips the statusCode is undefined.
 *            Previously, any error removed the subscription; this was wrong
 *            because a transient network error caused us to LOSE a valid
 *            subscriber forever.
 *
 *  [Fix #3]  If the caller is privileged (admin/teacher/internal) and sends
 *            a message, and `sent === 0` (no endpoint delivered the payload),
 *            we now return HTTP 502 with a descriptive flag so the caller
 *            (DB trigger / frontend toast) can show: "لم يتم توصيل الإشعار
 *            لعدم تسجيل الجهاز" instead of silently reporting success.
 *
 *  [Fix #4]  Try to refresh VAPID headers. Previously vapidPublic was stripped
 *            of `=` padding which is correct for some vendors, but on some
 *            Xiaomi/Huawei custom ROMs the stripped key caused signature
 *            mismatches (silent 401 from push service). We now keep the raw
 *            trimmed value as a fallback and decode it defensively.
 */
serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

  // Fix #4 — defensive VAPID handling
  const rawPublic  = (Deno.env.get("VAPID_PUBLIC_KEY")  ?? "").trim();
  const rawPrivate = (Deno.env.get("VAPID_PRIVATE_KEY") ?? "").trim();
  const vapidEmail  = (Deno.env.get("VAPID_EMAIL") ?? "mailto:support@edara.app").trim();

  const vapidPublic  = rawPublic;
  const vapidPrivate = rawPrivate;

  const rawFcmSa = (Deno.env.get("FIREBASE_SERVICE_ACCOUNT_JSON") ?? "").trim();
  let fcmServiceAccount: { project_id: string; client_email: string; private_key: string; token_uri?: string } | null = null;
  if (rawFcmSa) {
    try {
      const parsed = JSON.parse(rawFcmSa);
      if (parsed?.project_id && parsed?.client_email && parsed?.private_key) {
        fcmServiceAccount = parsed;
      }
    } catch (saErr) {
      console.warn("[Push] Invalid FIREBASE_SERVICE_ACCOUNT_JSON format:", saErr);
    }
  }
  let cachedFcmTokenPromise: Promise<string> | null = null;
  const resolveFcmToken = () => {
    if (!fcmServiceAccount) return null;
    if (!cachedFcmTokenPromise) {
      cachedFcmTokenPromise = getFcmAccessToken(fcmServiceAccount);
    }
    return cachedFcmTokenPromise;
  };

  if (!supabaseUrl || !supabaseServiceKey) {
    return jsonResponse({ error: "Supabase server secrets are not configured" }, 500);
  }

  if ((!vapidPublic || !vapidPrivate) && !fcmServiceAccount) {
    console.error("[Push] Neither VAPID keys nor FIREBASE_SERVICE_ACCOUNT_JSON configured in Supabase secrets");
    return jsonResponse({ error: "Push notifications not configured on server" }, 500);
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // ─── Auth / Caller verification ───────────────────────────────────────
  const authHeader = (req.headers.get("Authorization") ?? "").trim();
  const apiKey = (req.headers.get("apikey") ?? "").trim();
  let callerUserId: string | null = null;
  let callerSchoolId: string | null = null;
  let callerIsSuperAdmin = false;
  let callerIsPrivileged = false;
  let callerIsInternal = false;

  const rawToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : apiKey;

  if (rawToken) {
    // 🛡️ Security Fix: Only trust service_role if the rawToken matches the server secret directly
    if (rawToken === supabaseServiceKey.trim() || apiKey === supabaseServiceKey.trim()) {
      callerIsInternal = true;
      callerIsPrivileged = true;
    } else {
      const { data: { user }, error } = await supabase.auth.getUser(rawToken);
      if (error || !user) {
        console.error("[Push] Invalid or unverified JWT:", error?.message);
        return jsonResponse({ error: "Unauthorized", message: "Invalid or expired token" }, 401);
      }

      callerUserId = user.id;

      const { data: roleData, error: roleError } = await supabase
        .from("user_roles")
        .select("role, school_id, is_super_admin")
        .eq("user_id", callerUserId)
        .single();

      if (roleError || !roleData) {
        return jsonResponse({ error: "Forbidden", message: "User role not found" }, 403);
      }

      callerSchoolId = roleData.school_id ?? null;
      callerIsSuperAdmin = roleData.is_super_admin === true;
      callerIsPrivileged = callerIsSuperAdmin || roleData.role === "admin" || roleData.role === "teacher";

      if (callerIsPrivileged && !callerIsSuperAdmin && !callerSchoolId) {
        return jsonResponse({ error: "Forbidden", message: "Caller has no school scope" }, 403);
      }
    }
  } else {
    return jsonResponse({ error: "Unauthorized", message: "Missing or invalid Authorization header" }, 401);
  }

  // ─── Body parsing ────────────────────────────────────────────────────
  let bodyData: any;
  try {
    bodyData = await req.json();
  } catch {
    return jsonResponse({ error: "Invalid JSON body" }, 400);
  }

  const { user_id, title, body, url, type, urgent, ttl, conversation_id, notification_id, room_id, dedup_key } = bodyData;

  if (!user_id || !body) {
    return jsonResponse({ error: "user_id and body are required" }, 400);
  }

  let authorizedParentMessaging = false;
  if (!callerIsPrivileged && callerUserId !== user_id && callerUserId) {
    if (type === "conversation_new_message" && conversation_id) {
      const { data: convRow } = await supabase
        .from("conversations")
        .select("parent_id, school_id")
        .eq("id", conversation_id)
        .maybeSingle();
      if (convRow && convRow.parent_id === callerUserId) {
        const { data: targetAdmin } = await supabase
          .from("user_roles")
          .select("role, is_super_admin")
          .eq("user_id", user_id)
          .eq("school_id", convRow.school_id)
          .maybeSingle();
        if (targetAdmin && (targetAdmin.role === "admin" || targetAdmin.is_super_admin === true)) {
          authorizedParentMessaging = true;
          callerSchoolId = convRow.school_id;
        }
      }
    } else if (type === "class_chat_message" && room_id) {
      const { data: roomRow } = await supabase
        .from("class_chat_rooms")
        .select("class_id, school_id")
        .eq("id", room_id)
        .maybeSingle();
      if (roomRow) {
        const { data: linkRow } = await supabase
          .from("student_parents")
          .select("id, students!inner(class_id, school_id)")
          .eq("parent_id", callerUserId)
          .eq("students.class_id", roomRow.class_id)
          .eq("students.school_id", roomRow.school_id)
          .limit(1)
          .maybeSingle();
        if (linkRow) {
          authorizedParentMessaging = true;
          callerSchoolId = roomRow.school_id;
        }
      }
    }
  }

  if (!callerIsPrivileged && callerUserId !== user_id && !authorizedParentMessaging) {
    return jsonResponse({ error: "Forbidden", message: "You can only send notifications to yourself" }, 403);
  }

  // ─── Load target user profile + subscriptions ────────────────────────
  const { data: profile } = await supabase
    .from("profiles")
    .select("school_id, notification_prefs, schools(name, logo_url)")
    .eq("id", user_id)
    .maybeSingle();

  if (!profile) {
    return jsonResponse({ error: "Target user not found" }, 404);
  }

  if ((callerIsPrivileged || authorizedParentMessaging) && !callerIsInternal && !callerIsSuperAdmin && profile.school_id !== callerSchoolId) {
    return jsonResponse({ error: "Forbidden", message: "Cross-tenant notification denied" }, 403);
  }

  const targetPrefs = (profile as any).notification_prefs as Record<string, any> | null | undefined;
  const prefCat = getPrefCategory(type);
  if (targetPrefs && (targetPrefs.muted === true || targetPrefs[prefCat] === false)) {
    return jsonResponse({
      message: "Notification skipped by user preferences",
      sent: 0,
      skipped_by_preferences: true,
    }, 200);
  }

  const dedupToken = dedup_key ? String(dedup_key) : (notification_id ? `notif-${notification_id}` : null);
  if (dedupToken && isRecentlyPushed(`${user_id}:${dedupToken}`)) {
    return jsonResponse({
      message: "Duplicate push skipped",
      sent: 0,
      deduplicated: true,
    }, 200);
  }

  const { data: subscriptions, error: subError } = await supabase
    .from("push_subscriptions")
    .select("id, subscription, endpoint, created_at, failure_count, last_failure_at")
    .eq("user_id", user_id);

  if (subError) {
    console.error("[Push] DB error fetching subscriptions:", subError);
    return jsonResponse({ error: "Database error", message: subError.message }, 500);
  }

  if (!subscriptions || subscriptions.length === 0) {
    // Fix #3 — explicit signal when nobody to send to
    return jsonResponse({
      message: "No subscriptions found for user",
      sent: 0,
      total: 0,
      has_active_subscription: false,
    }, 200);
  }

  // ─── Build push payload (matches expected SW data structure) ─────────
  const schoolName = (profile?.schools as any)?.name ?? "إشعار من المدرسة";
  const schoolLogo = (profile?.schools as any)?.logo_url ?? null;

  // ✅ شمّل كل أنواع الرسائل بما فيها class_chat و conversations
  const MESSAGE_TYPES = [
    "teacher_message", "broadcast_message",
    "conversation_new_message", "conversation_admin_reply",
    "class_chat_message",
  ];
  const isMessage = MESSAGE_TYPES.includes(type ?? "") || url === "/messages" || url?.startsWith?.("/conversations");

  // ✅ استخرج الـ URL الصحيح حسب النوع
  const targetUrl = url
    ?? (type === "new_exam"
      ? "/exams"
      : (type === "exam_completed" ? "/classes" : (isMessage ? "/conversations" : "/notifications")));

  // Fix #1 — Pick TTL / urgency: Maximize TTL (28 days) and force High Urgency to wake sleeping devices
  const effectiveUrgent = true;
  const effectiveTtl = typeof ttl === "number" && ttl > 0
    ? ttl
    : 60 * 60 * 24 * 28;  /* 28 days (Max RFC Time-To-Live so sleeping devices NEVER drop notifications) */

  // ✅ استخدم room_id كـ topic لو conversation_id مش موجود
  const effectiveTopic = conversation_id
    ? `conv-${conversation_id}`
    : (bodyData.room_id ? `room-${bodyData.room_id}` : (isMessage ? "messages" : "general"));

  const pushOptions: any = {
    vapidDetails: {
      subject: vapidEmail,
      publicKey: vapidPublic,
      privateKey: vapidPrivate,
    },
    TTL: effectiveTtl,
    headers: {
      Urgency: "high",
      Topic: effectiveTopic,
    },
  };

  const payload = JSON.stringify({
    title: title ?? schoolName,
    body: body.toString(),
    icon: schoolLogo,
    badge: "/icons/badge-72.png",
    type: type ?? (isMessage ? "teacher_message" : "general"),
    url: targetUrl,
    notification_id: notification_id ?? null,
    dedup_key: dedupToken,
    tag: dedupToken ?? effectiveTopic,
    conversation_id: conversation_id ?? bodyData.room_id ?? null,
    urgent: effectiveUrgent,
    priority: effectiveUrgent ? "high" : "default",
    data: { url: targetUrl, tag: dedupToken ?? effectiveTopic },
  });

  // ─── Send to each subscription, classify failures correctly ──────────
  const endpointsToDelete: string[] = [];
  const subscriptionsToIncrement: { id: string; code: number | null }[] = [];
  const subscriptionsToReset: string[] = [];
  let transientFailures = 0;
  let sent = 0;
  // Per-subscription result details — logged at end for observability
  const deliveryLog: unknown[] = [];

  const PERMANENT_THRESHOLD = 3;
  const INSTANT_DELETE_CODES = [404, 410];
  const STRIKE_CODES = [403];

  await Promise.allSettled(
    subscriptions.map(async (sub: any) => {
      let pushSubscriptionObject: any = sub.subscription;

      // If DB stored JSON as string (legacy data shape fallback) — decode once
      if (typeof pushSubscriptionObject === "string") {
        try {
          pushSubscriptionObject = JSON.parse(pushSubscriptionObject);
        } catch (_parseErr) {
          endpointsToDelete.push(sub.endpoint);
          const entry = { success: false, reason: "invalid_json_stored", endpoint: sub.endpoint.substring(0, 50) };
          deliveryLog.push(entry);
          return entry;
        }
      }

      // ─── Native Android FCM path ──────────────────────────────────────
      const isAndroidFcm =
        sub.endpoint?.startsWith("fcm:") ||
        pushSubscriptionObject?.platform === "android_fcm";

      if (isAndroidFcm) {
        const fcmToken =
          pushSubscriptionObject?.token ||
          (sub.endpoint?.startsWith("fcm:") ? sub.endpoint.slice(4) : "");

        if (!fcmToken) {
          endpointsToDelete.push(sub.endpoint);
          const entry = { success: false, reason: "missing_fcm_token", permanent: true };
          deliveryLog.push(entry);
          return entry;
        }

        if (!fcmServiceAccount) {
          transientFailures++;
          const entry = { success: false, platform: "android_fcm", permanent: false, reason: "fcm_not_configured" };
          deliveryLog.push(entry);
          return entry;
        }

        try {
          const accessToken = await resolveFcmToken()!;
          const fcmRes = await sendFcmV1Message({
            projectId: fcmServiceAccount.project_id,
            accessToken,
            token: fcmToken,
            title: title ?? schoolName,
            body: body.toString(),
            tag: dedupToken ?? effectiveTopic,
            data: {
              url: String(targetUrl),
              type: String(type ?? (isMessage ? "teacher_message" : "general")),
              notification_id: notification_id ? String(notification_id) : "",
              conversation_id: String(conversation_id ?? bodyData.room_id ?? ""),
            },
          });

          if (fcmRes.ok) {
            sent++;
            subscriptionsToReset.push(sub.id);
            const entry = { success: true, platform: "android_fcm", endpoint: sub.endpoint.substring(0, 40) + "..." };
            deliveryLog.push(entry);
            return entry;
          }

          if (fcmRes.errorCode === "UNREGISTERED" || fcmRes.statusCode === 404 || fcmRes.statusCode === 410) {
            endpointsToDelete.push(sub.endpoint);
            const entry = { success: false, platform: "android_fcm", statusCode: fcmRes.statusCode, permanent: true, reason: fcmRes.errorCode || "fcm_unregistered" };
            deliveryLog.push(entry);
            return entry;
          }

          transientFailures++;
          const entry = { success: false, platform: "android_fcm", statusCode: fcmRes.statusCode, permanent: false, reason: fcmRes.message };
          deliveryLog.push(entry);
          return entry;
        } catch (fcmErr: any) {
          transientFailures++;
          const entry = { success: false, platform: "android_fcm", permanent: false, message: fcmErr?.message ?? "fcm_error" };
          deliveryLog.push(entry);
          return entry;
        }
      }

      if (!vapidPublic || !vapidPrivate) {
        transientFailures++;
        const entry = { success: false, platform: "web", permanent: false, reason: "vapid_not_configured" };
        deliveryLog.push(entry);
        return entry;
      }

      try {
        await webpush.sendNotification(pushSubscriptionObject, payload, pushOptions);
        sent++;
        subscriptionsToReset.push(sub.id);
        const entry = { success: true, endpoint: sub.endpoint.substring(0, 40) + "..." };
        deliveryLog.push(entry);
        return entry;
      } catch (err: any) {
        const statusCode = typeof err.statusCode === "number" ? err.statusCode : null;
        const errBody = typeof err.body === "string" ? err.body : "";

        const isInvalidSubscription =
          !pushSubscriptionObject ||
          !pushSubscriptionObject.endpoint ||
          !pushSubscriptionObject.keys ||
          !pushSubscriptionObject.keys.p256dh ||
          !pushSubscriptionObject.keys.auth;

        if (isInvalidSubscription) {
          endpointsToDelete.push(sub.endpoint);
          const entry = { success: false, reason: "invalid_subscription_object", permanent: true };
          deliveryLog.push(entry);
          return entry;
        }

        if (statusCode != null && INSTANT_DELETE_CODES.includes(statusCode)) {
          endpointsToDelete.push(sub.endpoint);
          console.warn(
            `[Push] Removing INSTANTLY dead endpoint (code=${statusCode}):`,
            sub.endpoint.substring(0, 50) + "...",
            errBody ? (" body: " + errBody.substring(0, 160)) : ""
          );
          const entry = { success: false, statusCode, permanent: true, reason: "instant_dead", endpoint: sub.endpoint.substring(0, 50) };
          deliveryLog.push(entry);
          return entry;
        }

        if (statusCode != null && STRIKE_CODES.includes(statusCode)) {
          const currentFailures = typeof sub.failure_count === "number" ? sub.failure_count : 0;
          const newCount = currentFailures + 1;

          if (newCount >= PERMANENT_THRESHOLD) {
            endpointsToDelete.push(sub.endpoint);
            console.warn(
              `[Push] Removing endpoint after ${newCount}x consecutive ${statusCode} failures (3-strike rule):`,
              sub.endpoint.substring(0, 50) + "..."
            );
            const entry = { success: false, statusCode, permanent: true, reason: `strike_${newCount}_delete`, strikes: newCount };
            deliveryLog.push(entry);
            return entry;
          } else {
            subscriptionsToIncrement.push({ id: sub.id, code: statusCode });
            console.warn(
              `[Push] ${statusCode} STRIKE ${newCount}/${PERMANENT_THRESHOLD} for endpoint — keeping subscription for retry:`,
              sub.endpoint.substring(0, 50) + "..."
            );
            const entry = { success: false, statusCode, permanent: false, reason: `strike_${newCount}_retry`, strikes: newCount };
            deliveryLog.push(entry);
            return entry;
          }
        }

        // Transient failure
        transientFailures++;
        console.warn(
          `[Push] TEMPORARY failure (code=${statusCode ?? "unknown"}, endpoint=${sub.endpoint.substring(0, 50)}...). Keeping subscription for next attempt.`,
          err?.message ?? ""
        );
        const entry = { success: false, statusCode, permanent: false, message: err?.message ?? null };
        deliveryLog.push(entry);
        return entry;
      }
    }),
  );

  // ─── Bulk-delete endpoints that are confirmed dead forever ────────────
  if (endpointsToDelete.length > 0) {
    try {
      const { error: delErr } = await supabase
        .from("push_subscriptions")
        .delete()
        .in("endpoint", endpointsToDelete);
      if (delErr) console.error("[Push] Failed to prune dead subscriptions:", delErr);
      else console.log(`[Push] Pruned ${endpointsToDelete.length} dead subscriptions for user ${user_id}`);
    } catch (e) {
      console.error("[Push] Prune cleanup crashed:", e);
    }
  }

  // ─── Reset failure_count for subscriptions that delivered OK ──────────
  if (subscriptionsToReset.length > 0) {
    try {
      const { error: rstErr } = await supabase
        .from("push_subscriptions")
        .update({ failure_count: 0, last_failure_at: null })
        .in("id", subscriptionsToReset);
      if (rstErr) console.error("[Push] Failed to reset failure_count:", rstErr);
    } catch (e) {
      console.error("[Push] Reset failure_count crashed:", e);
    }
  }

  // ─── Increment failure_count for 403 strike candidates ────────────────
  if (subscriptionsToIncrement.length > 0) {
    try {
      // Do them one at a time because PostgREST doesn't support per-row
      // increments with different IDs easily via a simple RPC-like call.
      await Promise.all(
        subscriptionsToIncrement.map(({ id, code }) =>
          supabase
            .from("push_subscriptions")
            .update({
              failure_count: (subscriptions.find((s: any) => s.id === id)?.failure_count ?? 0) + 1,
              last_failure_at: new Date().toISOString(),
              last_failure_code: code,
            })
            .eq("id", id)
        )
      );
      console.log(`[Push] Bumped strike counter on ${subscriptionsToIncrement.length} subscriptions for user ${user_id}`);
    } catch (e) {
      console.error("[Push] Strike increment cleanup crashed:", e);
    }
  }

  const total = subscriptions.length;

  // Log full delivery summary for observability
  console.log(`[Push] Delivery summary for user ${user_id}: sent=${sent}/${total}, transient=${transientFailures}, pruned=${endpointsToDelete.length}`, JSON.stringify(deliveryLog));

  // Fix #3 — Return correct status + descriptive flags so callers can react
  const noActiveSubscriptionsAtAll = sent === 0 && transientFailures === 0 && endpointsToDelete.length === total;
  const allAttemptsFailedTemporarily = sent === 0 && transientFailures > 0;

  const responseBody = {
    success: sent > 0,
    sent,
    total,
    transient_failures: transientFailures,
    pruned_dead_subscriptions: endpointsToDelete.length,
    has_active_subscription: sent > 0 || transientFailures > 0,
    no_device_registered: noActiveSubscriptionsAtAll,
    temporary_outage: allAttemptsFailedTemporarily,
    delivery_log: deliveryLog,
  };

  // ─── Write delivery log to notification_delivery_logs ──────────────────
  // Non-fatal: if this fails, the HTTP response is unchanged.
  if (notification_id) {
    try {
      const noDeviceYet = sent === 0 && transientFailures === 0 && endpointsToDelete.length === total;
      const allTransient = sent === 0 && transientFailures > 0;
      await supabase.from('push_delivery_log').insert({
        notification_id,
        sent_count: sent,
        total_subscriptions: total,
        has_active_subscription: sent > 0 || transientFailures > 0,
        no_device_registered: noDeviceYet,
        temporary_outage: allTransient,
        raw_response: {
          sent, total,
          transient_failures: transientFailures,
          pruned: endpointsToDelete.length,
          delivery_log: deliveryLog,
        },
      });
    } catch (logErr) {
      console.warn('[Push] Delivery log write failed (non-fatal):', logErr);
    }
  }

  // Return 502 (Bad Gateway = upstream provider failure) when we couldn't
  // deliver to ANY subscription — this lets the DB trigger / caller know
  // "delivery failed" instead of looking like success. For partial success
  // (some delivered, some dead) we still return 200 because the message
  // reached at least one device.
  const httpStatus =
    noActiveSubscriptionsAtAll  ? 200  /* normal: user just never subscribed */
    : allAttemptsFailedTemporarily ? 502 /* try again */
    : sent === 0                   ? 502 /* definitive failure on all */
    : 200;

  return jsonResponse(responseBody, httpStatus);
});

