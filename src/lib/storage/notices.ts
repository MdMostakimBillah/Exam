import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createClient } from '@/lib/supabase/client';
import { Notice } from '../types';

const TABLE = 'notices';

const NOTICE_COLUMNS =
  'id,title,message,type,target,expires_at,created_by,created_at,updated_at';

function mapNotice(data: any): Notice {
  return {
    id: data.id,
    title: data.title,
    message: data.message,
    type: data.type ?? 'info',
    target: data.target ?? 'ALL_INSTITUTIONS',
    expiresAt: data.expires_at ?? null,
    createdBy: data.created_by ?? null,
    createdAt: data.created_at,
    updatedAt: data.updated_at,
  };
}

/** Returns true if a notice has not passed its expiration timestamp. */
export function isNoticeActive(notice: Pick<Notice, 'expiresAt'>, nowMs = Date.now()): boolean {
  if (!notice.expiresAt) return true;
  const expiresMs = new Date(notice.expiresAt).getTime();
  return Number.isFinite(expiresMs) ? expiresMs > nowMs : true;
}

/** Super admin: fetch every notice (both active and expired), newest first. */
export async function fetchAllNotices(): Promise<Notice[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from(TABLE)
    .select(NOTICE_COLUMNS)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(mapNotice);
}

/** Institutions: fetch only active (non-expired) notices, newest first. */
export async function fetchActiveNotices(): Promise<Notice[]> {
  const supabase = createClient();
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from(TABLE)
    .select(NOTICE_COLUMNS)
    .eq('target', 'ALL_INSTITUTIONS')
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order('created_at', { ascending: false });
  if (error) throw error;
  const nowMs = Date.now();
  return (data || []).map(mapNotice).filter((n: Notice) => isNoticeActive(n, nowMs));
}

export interface CreateNoticeInput {
  title: string;
  message: string;
  type: Notice['type'];
  expiresAt?: string | null;
}

export async function createInstitutionNotice(input: CreateNoticeInput): Promise<Notice> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('create_institution_notice', {
    p_title: input.title.trim(),
    p_message: input.message.trim(),
    p_type: input.type,
    p_expires_at: input.expiresAt ?? null,
  });
  if (error) throw error;
  return mapNotice(data);
}

export async function deleteInstitutionNotice(id: string): Promise<boolean> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc('delete_institution_notice', {
    p_notice_id: id,
  });
  if (error) throw error;
  return Boolean(data);
}

/** Super admin hook: all institution notices (active + expired). */
export function useNotices(enabled = true) {
  return useQuery({
    queryKey: ['notices', 'all'],
    queryFn: fetchAllNotices,
    enabled,
    staleTime: 15 * 1000,
    refetchOnWindowFocus: true,
  });
}

/**
 * Institution dashboard hook: active notices for all institutions.
 * Schedules an exact client-side timeout for the next expiration timestamp
 * so an expired notice is removed from the UI immediately without reloading.
 */
export function useActiveNotices(enabled = true) {
  const query = useQuery({
    queryKey: ['notices', 'active'],
    queryFn: fetchActiveNotices,
    enabled,
    staleTime: 15 * 1000,
    refetchInterval: 60 * 1000,
    refetchOnWindowFocus: true,
  });

  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const list = query.data;
    if (!list || list.length === 0) return;

    const current = Date.now();
    let nextExpiryMs: number | null = null;
    for (const notice of list) {
      if (!notice.expiresAt) continue;
      const exp = new Date(notice.expiresAt).getTime();
      if (Number.isFinite(exp) && exp > current) {
        if (nextExpiryMs === null || exp < nextExpiryMs) {
          nextExpiryMs = exp;
        }
      }
    }

    if (nextExpiryMs === null) return;
    // Clamp to max safe setTimeout delay (~24.8 days)
    const delay = Math.min(Math.max(nextExpiryMs - current + 150, 200), 2147483647);
    const timer = setTimeout(() => {
      setNowMs(Date.now());
    }, delay);
    return () => clearTimeout(timer);
  }, [query.data, nowMs]);

  const activeData = useMemo(
    () => (query.data || []).filter((n) => isNoticeActive(n, nowMs)),
    [query.data, nowMs]
  );

  return {
    ...query,
    data: activeData,
  };
}

export function useCreateInstitutionNotice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: createInstitutionNotice,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notices'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

export function useDeleteInstitutionNotice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: deleteInstitutionNotice,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['notices'] });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
  });
}

/**
 * Live notice sync across users (mounted once app-wide in providers.tsx).
 * When the super admin creates or deletes a notice, every connected
 * institution dashboard updates immediately without a page reload.
 */
export function useNoticesRealtimeSync(enabled = true) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const supabase = createClient();
    const channel = supabase
      .channel('notices-live-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notices' },
        () => {
          qc.invalidateQueries({ queryKey: ['notices'] });
          qc.invalidateQueries({ queryKey: ['notifications'] });
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications' },
        () => {
          qc.invalidateQueries({ queryKey: ['notifications'] });
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [qc, enabled]);
}
