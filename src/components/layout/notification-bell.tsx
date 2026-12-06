import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { Bell } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/app/auth'
import { Button } from '@/components/ui/button'

/** Contador de não lidas com atualização em tempo real (Supabase Realtime, filtrado por user_id). */
export function NotificationBell() {
  const { context } = useAuth()
  const qc = useQueryClient()
  const userId = context?.user_id

  const { data: unread = 0 } = useQuery({
    queryKey: ['notifications', 'unread', userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)
      if (error) throw error
      return count ?? 0
    },
  })

  useEffect(() => {
    if (!userId) return
    const channel = supabase
      .channel(`notifications:${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, (payload) => {
        const n = payload.new as { title?: string; body?: string; severity?: string }
        void qc.invalidateQueries({ queryKey: ['notifications'] })
        const show = n.severity === 'critical' || n.severity === 'warning' ? toast.warning : toast.info
        show(n.title ?? 'Nova notificação', { description: n.body ?? undefined })
      })
      .subscribe()
    return () => {
      void supabase.removeChannel(channel)
    }
  }, [userId, qc])

  return (
    <Button asChild variant="ghost" size="icon" className="relative" aria-label={`Notificações${unread ? ` (${unread} não lidas)` : ''}`}>
      <Link to="/notificacoes">
        <Bell className="size-[18px]" />
        {unread > 0 && (
          <span className="absolute top-1 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold text-destructive-foreground tabular">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </Link>
    </Button>
  )
}
