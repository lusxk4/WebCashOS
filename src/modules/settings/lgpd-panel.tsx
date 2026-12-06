import { useEffect, useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, FileLock2, Plus, UserX } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { useStepUp } from '@/app/step-up'
import { DataTable, FilterSelect, TableToolbar, escapeLike, useDebounced, type Column } from '@/components/shared/data-table'
import { FormField } from '@/components/shared/form-field'
import { EmptyState } from '@/components/shared/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { todaySP as todayISO } from '@/lib/dates'
import { getErrorMessage, type StepUpResult } from '@/lib/errors'
import { formatDate, formatDateTime } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import { DSR_STATUS, DSR_TYPE_LABELS } from './api'

interface DsrRow {
  id: string
  company_id: string
  customer_id: string | null
  request_type: string
  status: string
  requester_name: string
  requester_email: string | null
  details: string | null
  due_at: string
  completed_at: string | null
  resolution_notes: string | null
  created_at: string
  customer: { full_name: string; anonymized_at: string | null } | null
}

const PAGE = 20

export function LgpdPanel() {
  const { can, context } = useAuth()
  const { companyId } = useCompanyScope()
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(0)
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState<DsrRow | null>(null)
  const canCreate = context?.is_ceo || (companyId ? can('lgpd.create', companyId) : can('lgpd.create'))

  const list = useQuery({
    queryKey: ['lgpd', 'requests', companyId, status, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      let q = supabase.from('data_subject_requests')
        .select('*, customer:customers(full_name, anonymized_at)', { count: 'exact' })
        .order('created_at', { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1)
      if (companyId) q = q.eq('company_id', companyId)
      if (status) q = q.eq('status', status)
      const { data, error, count } = await q
      if (error) throw error
      return { rows: data as unknown as DsrRow[], total: count ?? 0 }
    },
  })
  const companyName = (id: string) => context?.companies.find((c) => c.company_id === id)?.name ?? '—'
  const today = todayISO()

  const columns: Column<DsrRow>[] = [
    { key: 'created', header: 'Aberta em', className: 'tabular whitespace-nowrap text-muted-foreground', cell: (r) => formatDate(r.created_at) },
    {
      key: 'who', header: 'Titular',
      cell: (r) => (
        <div className="min-w-0 max-w-[12rem] sm:max-w-xs">
          <p className="truncate font-medium">{r.customer?.full_name ?? r.requester_name}</p>
          <p className="truncate text-xs text-muted-foreground">{DSR_TYPE_LABELS[r.request_type]}{!companyId && ` · ${companyName(r.company_id)}`}</p>
        </div>
      ),
    },
    {
      key: 'due', header: 'Prazo', headClassName: 'hidden sm:table-cell', className: 'hidden sm:table-cell tabular whitespace-nowrap',
      cell: (r) => {
        const open = ['open', 'in_progress'].includes(r.status)
        return <span className={open && r.due_at < today ? 'font-medium text-destructive' : undefined}>{formatDate(r.due_at)}{open && r.due_at < today && ' (vencido)'}</span>
      },
    },
    { key: 'status', header: 'Situação', cell: (r) => <Badge variant={DSR_STATUS[r.status]?.variant}>{DSR_STATUS[r.status]?.label ?? r.status}</Badge> },
  ]

  return (
    <div className="space-y-5">
      <div className="rounded-lg border bg-muted/30 p-4 text-sm text-muted-foreground">
        <p className="flex items-start gap-2"><FileLock2 className="mt-0.5 size-4 shrink-0 text-primary" />
          <span>Solicitações de titulares (LGPD, art. 18). O prazo padrão de resposta é de 15 dias. A <strong className="text-foreground">exclusão</strong> é feita por
          anonimização: dados pessoais são removidos (inclusive do histórico de auditoria e notificações) e os registros financeiros são preservados por obrigação legal.</span>
        </p>
      </div>
      <Card className="overflow-hidden">
        <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 border-b">
          <div>
            <CardTitle>Solicitações de titulares</CardTitle>
            <CardDescription>Exportação dos dados, correção e anonimização.</CardDescription>
          </div>
          {canCreate && <Button size="sm" onClick={() => setCreating(true)}><Plus /> Nova solicitação</Button>}
        </CardHeader>
        <TableToolbar>
          <FilterSelect value={status} onChange={(v) => { setStatus(v); setPage(0) }} placeholder="Situação" allLabel="Todas as situações"
            options={Object.entries(DSR_STATUS).map(([value, s]) => ({ value, label: s.label }))} />
        </TableToolbar>
        <DataTable columns={columns} rows={list.data?.rows} isLoading={list.isLoading} error={list.error} onRetry={() => list.refetch()}
          rowKey={(r) => r.id} onRowClick={setSelected} total={list.data?.total} page={page} pageSize={PAGE} onPageChange={setPage}
          empty={<EmptyState icon={<FileLock2 />} title="Nenhuma solicitação" description="Registre aqui os pedidos de acesso, portabilidade, correção ou exclusão recebidos dos titulares." />} />
      </Card>
      <NewRequestDialog open={creating} onOpenChange={setCreating} />
      <RequestSheet row={selected} companyName={companyName} onClose={() => setSelected(null)} onChanged={(r) => setSelected(r)} />
    </div>
  )
}

function NewRequestDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { companiesWith, context } = useAuth()
  const { companyId: scopeCompany } = useCompanyScope()
  const qc = useQueryClient()
  const companies = context?.is_ceo ? (context.companies ?? []) : companiesWith('lgpd.create')
  const [companyId, setCompanyId] = useState('')
  const [type, setType] = useState('access')
  const [customer, setCustomer] = useState<{ id: string; full_name: string } | null>(null)
  const [search, setSearch] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [details, setDetails] = useState('')
  const debounced = useDebounced(search)

  useEffect(() => {
    if (!open) return
    setCompanyId(scopeCompany && companies.some((c) => c.company_id === scopeCompany) ? scopeCompany : (companies[0]?.company_id ?? ''))
    setType('access'); setCustomer(null); setSearch(''); setName(''); setEmail(''); setDetails('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const results = useQuery({
    queryKey: ['lgpd', 'customer-search', companyId, debounced],
    enabled: open && !!companyId && debounced.trim().length >= 2 && !customer,
    queryFn: async () => {
      const term = `%${escapeLike(debounced.trim())}%`
      const { data, error } = await supabase.from('customers').select('id, full_name, email')
        .eq('company_id', companyId).is('anonymized_at', null).or(`full_name.ilike.${term},email.ilike.${term}`).limit(6)
      if (error) throw error
      return data
    },
  })

  const create = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('data_subject_requests').insert({
        company_id: companyId, customer_id: customer?.id ?? null, request_type: type,
        requester_name: name.trim(), requester_email: email.trim() || null, details: details.trim() || null,
      })
      if (error) throw error
    },
    onSuccess: () => { toast.success('Solicitação registrada'); void qc.invalidateQueries({ queryKey: ['lgpd'] }); onOpenChange(false) },
    onError: (e) => toast.error(getErrorMessage(e)),
  })
  const emailOk = email.trim() === '' || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())
  const valid = !!companyId && name.trim().length >= 2 && emailOk && details.length <= 3000 && (type !== 'deletion' || !!customer)

  return (
    <Dialog open={open} onOpenChange={(o) => !create.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Nova solicitação LGPD</DialogTitle>
          <DialogDescription>Registre o pedido como recebido do titular. O prazo de resposta é calculado automaticamente (15 dias).</DialogDescription>
        </DialogHeader>
        <form id="new-dsr" className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (valid) create.mutate() }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Empresa" htmlFor="dsr-company" required>
              <Select value={companyId} onValueChange={(v) => { setCompanyId(v); setCustomer(null) }}>
                <SelectTrigger id="dsr-company"><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>{companies.map((c) => <SelectItem key={c.company_id} value={c.company_id}>{c.name}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
            <FormField label="Tipo" htmlFor="dsr-type" required>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger id="dsr-type"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(DSR_TYPE_LABELS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </FormField>
          </div>
          <FormField label="Cliente (titular)" htmlFor="dsr-customer" hint={type === 'deletion' ? 'Obrigatório para pedidos de exclusão.' : 'Vincule o cadastro, se existir.'}>
            {customer ? (
              <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                <span className="truncate font-medium">{customer.full_name}</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setCustomer(null)}>Trocar</Button>
              </div>
            ) : (
              <div className="relative">
                <Input id="dsr-customer" placeholder="Buscar por nome ou e-mail" value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" />
                {results.data && debounced.trim().length >= 2 && (
                  <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-md border bg-popover text-sm shadow-md">
                    {results.data.length === 0 && <li className="px-3 py-2 text-muted-foreground">Nenhum cliente encontrado</li>}
                    {results.data.map((c) => (
                      <li key={c.id}>
                        <button type="button" className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-muted"
                          onClick={() => { setCustomer({ id: c.id, full_name: c.full_name }); if (!name) setName(c.full_name); if (!email && c.email) setEmail(c.email) }}>
                          <span className="font-medium">{c.full_name}</span>
                          {c.email && <span className="text-xs text-muted-foreground">{c.email}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Nome do solicitante" htmlFor="dsr-name" required><Input id="dsr-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} /></FormField>
            <FormField label="E-mail do solicitante" htmlFor="dsr-email" error={emailOk ? undefined : 'E-mail inválido'}><Input id="dsr-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></FormField>
          </div>
          <FormField label="Detalhes do pedido" htmlFor="dsr-details" hint={`${details.length}/3000`}>
            <Textarea id="dsr-details" rows={3} value={details} onChange={(e) => setDetails(e.target.value.slice(0, 3000))} />
          </FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={create.isPending}>Cancelar</Button>
          <Button type="submit" form="new-dsr" loading={create.isPending} disabled={!valid}>Registrar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function downloadJson(data: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function RequestSheet({ row, companyName, onClose, onChanged }: { row: DsrRow | null; companyName: (id: string) => string; onClose: () => void; onChanged: (r: DsrRow | null) => void }) {
  const { can, context } = useAuth()
  const { runCritical } = useStepUp()
  const qc = useQueryClient()
  const [notes, setNotes] = useState('')
  const [anonymizing, setAnonymizing] = useState(false)
  const [confirmName, setConfirmName] = useState('')
  const [anonError, setAnonError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => { setNotes(row?.resolution_notes ?? ''); setAnonymizing(false); setConfirmName(''); setAnonError(null) }, [row?.id, row?.resolution_notes])
  if (!row) return <Sheet open={false} onOpenChange={() => onClose()}><SheetContent /></Sheet>

  const cid = row.company_id
  const isCeo = !!context?.is_ceo
  const canHandle = isCeo || can('lgpd.create', cid)
  const canExport = isCeo || can('lgpd.export', cid)
  const canApprove = isCeo || can('lgpd.approve', cid)
  const open = ['open', 'in_progress'].includes(row.status)
  const anonymized = !!row.customer?.anonymized_at

  const refresh = async () => {
    void qc.invalidateQueries({ queryKey: ['lgpd'] })
    const { data } = await supabase.from('data_subject_requests').select('*, customer:customers(full_name, anonymized_at)').eq('id', row.id).single()
    onChanged((data as unknown as DsrRow) ?? null)
  }

  const setStatus = async (status: 'in_progress' | 'completed' | 'rejected') => {
    setBusy(status)
    try {
      const { error } = await supabase.from('data_subject_requests').update({ status, resolution_notes: notes.trim() || null }).eq('id', row.id)
      if (error) throw error
      toast.success(status === 'in_progress' ? 'Solicitação em andamento' : status === 'completed' ? 'Solicitação concluída' : 'Solicitação recusada')
      await refresh()
    } catch (e) {
      toast.error(getErrorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const exportData = async () => {
    if (!row.customer_id) return
    setBusy('export')
    try {
      const { data, error } = await supabase.rpc('lgpd_export_customer', { p_customer_id: row.customer_id, p_request_id: open ? row.id : undefined })
      if (error) throw error
      downloadJson(data, `lgpd-titular-${row.customer_id.slice(0, 8)}-${todayISO()}.json`)
      toast.success('Dados exportados', { description: 'A exportação foi registrada na auditoria.' })
      await refresh()
    } catch (e) {
      toast.error(getErrorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const anonymize = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!row.customer_id) return
    setBusy('anon')
    setAnonError(null)
    try {
      const res = await runCritical(async () => {
        const { data, error } = await supabase.rpc('lgpd_anonymize_customer', { p_customer_id: row.customer_id!, p_request_id: open ? row.id : undefined, p_confirm_name: confirmName })
        if (error) throw error
        return data as unknown as StepUpResult
      })
      if (res.ok) {
        toast.success('Titular anonimizado', { description: 'Dados pessoais removidos; registros financeiros preservados.' })
        setAnonymizing(false)
        void qc.invalidateQueries({ queryKey: ['customers'] })
        await refresh()
      } else {
        setAnonError(res.message ?? 'Não foi possível anonimizar.')
      }
    } catch (err) {
      setAnonError(getErrorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  return (
    <Sheet open onOpenChange={(o) => !o && !busy && onClose()}>
      <SheetContent className="w-[min(100vw,32rem)]">
        <SheetHeader>
          <SheetTitle>{DSR_TYPE_LABELS[row.request_type]}</SheetTitle>
          <SheetDescription>{companyName(cid)} · aberta em {formatDateTime(row.created_at)}</SheetDescription>
        </SheetHeader>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          <div><dt className="text-xs text-muted-foreground">Situação</dt><dd><Badge variant={DSR_STATUS[row.status]?.variant}>{DSR_STATUS[row.status]?.label}</Badge></dd></div>
          <div><dt className="text-xs text-muted-foreground">Prazo</dt><dd className="tabular">{formatDate(row.due_at)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Solicitante</dt><dd className="break-words">{row.requester_name}</dd></div>
          <div><dt className="text-xs text-muted-foreground">E-mail</dt><dd className="break-all">{row.requester_email ?? '—'}</dd></div>
          <div className="col-span-2"><dt className="text-xs text-muted-foreground">Cliente vinculado</dt>
            <dd>{row.customer_id
              ? anonymized ? <span className="text-muted-foreground">Titular anonimizado em {formatDate(row.customer!.anonymized_at)}</span>
                : can('customers.view', cid) || isCeo ? <Link className="text-primary underline-offset-2 hover:underline" to={`/clientes/${row.customer_id}`}>{row.customer?.full_name}</Link> : row.customer?.full_name ?? '—'
              : 'Não vinculado'}</dd></div>
          {row.details && <div className="col-span-2"><dt className="text-xs text-muted-foreground">Detalhes</dt><dd className="whitespace-pre-wrap break-words">{row.details}</dd></div>}
          {row.completed_at && <div className="col-span-2"><dt className="text-xs text-muted-foreground">Encerrada em</dt><dd className="tabular">{formatDateTime(row.completed_at)}</dd></div>}
        </dl>

        {row.customer_id && !anonymized && (canExport || canApprove) && (
          <div className="flex flex-wrap gap-2">
            {canExport && <Button variant="outline" size="sm" onClick={exportData} loading={busy === 'export'} disabled={!!busy}><Download /> Exportar dados (JSON)</Button>}
            {canApprove && open && row.request_type === 'deletion' && (
              <Button variant="destructive" size="sm" onClick={() => setAnonymizing(true)} disabled={!!busy}><UserX /> Anonimizar titular</Button>
            )}
          </div>
        )}

        {anonymizing && (
          <form onSubmit={anonymize} className="space-y-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3">
            <p className="text-sm">Ação irreversível. Nome, e-mail, telefone, documento e observações serão removidos do cadastro, do histórico e das notificações. Faturas e pagamentos permanecem.</p>
            <FormField label={`Digite o nome do titular (${row.customer?.full_name}) para confirmar`} htmlFor="anon-name">
              <Input id="anon-name" value={confirmName} onChange={(e) => setConfirmName(e.target.value)} autoComplete="off" spellCheck={false} />
            </FormField>
            {anonError && <p role="alert" className="text-sm text-destructive">{anonError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setAnonymizing(false)} disabled={busy === 'anon'}>Cancelar</Button>
              <Button type="submit" variant="destructive" size="sm" loading={busy === 'anon'} disabled={confirmName !== row.customer?.full_name}>Anonimizar</Button>
            </div>
          </form>
        )}

        {canHandle && open ? (
          <div className="space-y-3">
            <FormField label="Resposta / observações" htmlFor="dsr-notes" hint="Obrigatório para recusar. Não inclua dados pessoais desnecessários.">
              <Textarea id="dsr-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value.slice(0, 3000))} />
            </FormField>
            <div className="flex flex-wrap justify-end gap-2">
              {row.status === 'open' && <Button variant="outline" size="sm" onClick={() => setStatus('in_progress')} loading={busy === 'in_progress'} disabled={!!busy}>Iniciar atendimento</Button>}
              <Button variant="outline" size="sm" onClick={() => setStatus('rejected')} loading={busy === 'rejected'} disabled={!!busy || !notes.trim()}>Recusar</Button>
              <Button size="sm" onClick={() => setStatus('completed')} loading={busy === 'completed'}
                disabled={!!busy || (row.request_type === 'deletion' && !anonymized)}
                title={row.request_type === 'deletion' && !anonymized ? 'Anonimize o titular para concluir' : undefined}>Concluir</Button>
            </div>
          </div>
        ) : row.resolution_notes ? (
          <div><p className="text-xs text-muted-foreground">Resposta</p><p className="whitespace-pre-wrap break-words text-sm">{row.resolution_notes}</p></div>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
