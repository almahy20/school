import { supabase } from '@/integrations/supabase/client';
import { logger } from '@/utils/logger';

export interface SendPushPayload {
  userId: string;
  title?: string;
  body: string;
  url?: string;
  type?: string;
  conversationId?: string | null;
  roomId?: string | null;
  dedupKey?: string;
}

/**
 * Sends a push notification to a specific user via the Edge Function.
 * Requires the `send-push-notification` Edge Function to be deployed.
 */
export async function sendPushToUser({
  userId,
  title,
  body,
  url = '/',
  type,
  conversationId,
  roomId,
  dedupKey,
}: SendPushPayload) {
  // We'll wrap this in a check to ensure we have a session
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return; // Don't even try if not logged in

    const payloadBody: Record<string, any> = {
      user_id: userId,
      title,
      body,
      url,
    };
    if (type) payloadBody.type = type;
    if (conversationId) payloadBody.conversation_id = conversationId;
    if (roomId) payloadBody.room_id = roomId;
    if (dedupKey) payloadBody.dedup_key = dedupKey;

    const { data, error } = await supabase.functions.invoke('send-push-notification', {
      body: payloadBody,
    });

    if (error) {
      logger.error('Push notification error:', error);
      throw error;
    }
    return data;
  } catch (err) {
    logger.error('Failed to send push notification:', err);
    throw err;
  }
}

/**
 * Sends push notifications to multiple users at once.
 */
export async function sendPushToUsers({
  userIds,
  title,
  body,
  url = '/',
  type,
  conversationId,
  roomId,
  dedupKey,
}: {
  userIds: string[];
  title?: string;
  body: string;
  url?: string;
  type?: string;
  conversationId?: string | null;
  roomId?: string | null;
  dedupKey?: string;
}) {
  const uniqueUserIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueUserIds.length === 0) return;

  // Batch in chunks of 10 so large broadcasts don't exhaust browser connections
  for (let i = 0; i < uniqueUserIds.length; i += 10) {
    const batch = uniqueUserIds.slice(i, i + 10);
    await Promise.allSettled(
      batch.map((userId) =>
        sendPushToUser({ userId, title, body, url, type, conversationId, roomId, dedupKey })
      )
    );
  }
}
