import { Notification } from '../types';
import { createClient } from '@/lib/supabase/client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

const TABLE = 'notifications';

const NOTIFICATION_COLUMNS = 'id,user_id,title,message,type,read,created_at,link,notice_id,expires_at';

function mapNotification(data: any): Notification {
  return {
    id: data.id,
    userId: data.user_id,
    title: data.title,
    message: data.message,
    type: data.type,
    read: data.read,
    createdAt: data.created_at,
    link: data.link || undefined,
    noticeId: data.notice_id ?? null,
    expiresAt: data.expires_at ?? null,
  };
}

export function isNotificationActive(n: Pick<Notification, 'expiresAt'>, nowMs = Date.now()): boolean {
  if (!n.expiresAt) return true;
  const exp = new Date(n.expiresAt).getTime();
  return Number.isFinite(exp) ? exp > nowMs : true;
}

export async function getNotifications(userId: string): Promise<Notification[]> {
  return fetchNotifications(userId);
}

export async function fetchNotifications(userId: string, page: number = 1, pageSize: number = 50): Promise<Notification[]> {
  const supabase = createClient();
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from(TABLE)
    .select(NOTIFICATION_COLUMNS)
    .eq('user_id', userId)
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order('created_at', { ascending: false })
    .range(from, to);
  if (error) throw error;
  const nowMs = Date.now();
  return (data || []).map(mapNotification).filter((n: Notification) => isNotificationActive(n, nowMs));
}

export function useNotifications(userId: string) {
  const query = useQuery({
    queryKey: ['notifications', userId],
    queryFn: () => fetchNotifications(userId),
    enabled: !!userId,
    staleTime: 0,
    // Keep the bell badge fresh without a manual reload
    refetchInterval: 15000,
  });

  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const list = query.data;
    if (!list || list.length === 0) return;
    const current = Date.now();
    let nextExpiryMs: number | null = null;
    for (const n of list) {
      if (!n.expiresAt) continue;
      const exp = new Date(n.expiresAt).getTime();
      if (Number.isFinite(exp) && exp > current) {
        if (nextExpiryMs === null || exp < nextExpiryMs) nextExpiryMs = exp;
      }
    }
    if (nextExpiryMs === null) return;
    const delay = Math.min(Math.max(nextExpiryMs - current + 150, 200), 2147483647);
    const timer = setTimeout(() => setNowMs(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [query.data, nowMs]);

  const activeData = useMemo(
    () => (query.data ? query.data.filter((n) => isNotificationActive(n, nowMs)) : query.data),
    [query.data, nowMs]
  );

  return {
    ...query,
    data: activeData,
  };
}

export function useCreateNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (data: Omit<Notification, 'id' | 'createdAt'>) => {
      const supabase = createClient();
      const { data: result, error } = await supabase
        .from(TABLE)
        .insert({
          user_id: data.userId,
          title: data.title,
          message: data.message,
          type: data.type,
          read: data.read,
          link: data.link ?? null,
        })
        .select(NOTIFICATION_COLUMNS)
        .single();
      if (error) throw error;
      return mapNotification(result);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const supabase = createClient();
      const { error } = await supabase
        .from(TABLE)
        .update({ read: true })
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) => {
      const supabase = createClient();
      const { error } = await supabase
        .from(TABLE)
        .update({ read: true })
        .eq('user_id', userId);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useDeleteNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const supabase = createClient();
      const { error } = await supabase
        .from(TABLE)
        .delete()
        .eq('id', id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

/**
 * Create a notification for a specific user (cross-user insert via
 * SECURITY DEFINER RPC — RLS only allows inserting your own rows).
 */
export async function notifyUser(
  userId: string,
  title: string,
  message: string,
  type: Notification['type'] = 'info',
  link?: string
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.rpc('create_notification', {
    p_user_id: userId,
    p_title: title,
    p_message: message,
    p_type: type,
    p_link: link ?? null,
  });
  if (error) throw error;
}

/**
 * Create a notification for every super-admin user.
 * Used when an institution submits something needing review.
 */
export async function notifySuperAdmins(
  title: string,
  message: string,
  type: Notification['type'] = 'info',
  link?: string
): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.rpc('create_notification_for_super_admins', {
    p_title: title,
    p_message: message,
    p_type: type,
    p_link: link ?? null,
  });
  if (error) throw error;
}
