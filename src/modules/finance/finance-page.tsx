import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, Clock, FilePlus2, MoreHorizontal, Plus, Receipt, RefreshCw, TrendingDown, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/app/auth'
import { useCompanyScope } from '@/app/company-scope'
import { DataTable, FilterSelect, SearchInput, TableToolbar, useTableState, type Column } from '@/components/shared/data-table'
import { FormField } from '@/components/shared/form-field'
import { PageHeader } from '@/components/shared/page-header'
import { ExportMenu } from '@/components/shared/export-menu'
import { PeriodFilter, defaultPeriod, type PeriodValue } from '@/components/shared/period-filter'
import { StatCard } from '@/components/shared/stat-card'
import { EmptyState } from '@/components/shared/states'
import { INVOICE_STATUS, StatusBadge, statusOptions } from '@/components/shared/status-badge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { todaySP } from '@/lib/dates'
import { getErrorMessage } from '@/lib/errors'
import { formatCurrency, formatDate, formatDateTime, formatDays, formatNumber } from '@/lib/format'
import {
  GATEWAY_LABELS, LEDGER_KIND_LABELS, useAddFinancialEntry, useFinanceSummary, useInvoices, useLedger, usePayments, useRunBilling, type InvoiceRow,
} from './api'
import { InvoiceSheet, MethodLabel, NewInvoiceDialog } from './invoice-dialogs'
import { CompanyField, parseMoney } from './shared'

export function FinancePage() {
  const { can, context } = useAuth()
  const { companyId, currentCompany } = useCompanyScope()
  const [params, setParams] = useSearchParams()
  const [period, setPeriod] = useState<PeriodValue>(() => defaultPeriod('month'))
  const summary = useFinanceSummary(period.range.from, period.range.to, companyId)
  const [newInvoice, setNewInvoice] = useState(false)
  const [newEntry, setNewEntry] = useState(false)
  const runBilling = useRunBilling()
  const invoiceId = params.get('fatura')
  const openInvoice = (id: string | null) => {
    const next = new URLSearchParams(params)
    if (id) next.set('fatura', id)
    else next.delete('fatura')
    setParams(next, { replace: true })
  }
  const canCreate = companyId ? can('finance.create', companyId) : can('finance.create')
  const s = summary.data
  const loading = summary.isLoading

  const generate = async () => {
    if (!companyId) return
    try {
      const r = await runBilling.mutateAsync(companyId)
      toast.success(r.invoices_created === 0 ? 'Nenhuma cobrança pendente de emissão' : `${formatNumber(r.invoices_created)} cobrança(s) emitida(s)`)
    } catch (e) { toast.error(getErrorMessage(e)) }
  }

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="Financeiro"
        description={currentCompany ? `Faturas, recebimentos e livro-razão de ${currentCompany.name}.` : context?.is_ceo ? 'Visão consolidada de todas as empresas.' : 'Faturas, recebimentos e livro-razão.'}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <PeriodFilter value={period} onChange={setPeriod} />
            {canCreate && <Button onClick={() => setNewInvoice(true)}><Plus /> Nova cobrança</Button>}
            {canCreate && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild><Button variant="outline" size="icon" aria-label="Mais ações financeiras"><MoreHorizontal /></Button></DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuItem onSelect={() => setNewEntry(true)}><FilePlus2 /> Lançar receita ou despesa</DropdownMenuItem>
                  <DropdownMenuItem disabled={!companyId || runBilling.isPending} onSelect={generate}>
                    <RefreshCw /> {companyId ? 'Gerar cobranças agora' : 'Gerar cobranças (selecione uma empresa)'}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Recebido no período" icon={<Wallet />} tone="success" loading={loading} value={formatCurrency(s?.received)}
          hint={s && s.refunded > 0 ? `após ${formatCurrency(s.refunded)} em estornos` : undefined} />
        <StatCard label="Faturado no período" icon={<Receipt />} loading={loading} value={formatCurrency(s?.billed)} hint="por vencimento" />
        <StatCard label="A receber (no prazo)" icon={<Clock />} loading={loading} value={formatCurrency(s?.open_amount)} />
        <StatCard label="Vencido" icon={<AlertTriangle />} tone="danger" loading={loading} value={formatCurrency(s?.overdue_amount)}
          hint={s ? `${formatNumber(s.overdue_count)} fatura(s)` : undefined} />
        <StatCard label="Despesas no período" icon={<TrendingDown />} tone="warning" loading={loading} value={formatCurrency(s?.expenses)}
          hint={s && s.other_income > 0 ? `receitas avulsas: ${formatCurrency(s.other_income)}` : undefined} className="col-span-2 lg:col-span-1" />
      </div>

      <Tabs defaultValue="invoices">
        <TabsList className="mb-4">
          <TabsTrigger value="invoices">Faturas</TabsTrigger>
          <TabsTrigger value="payments">Pagamentos</TabsTrigger>
          <TabsTrigger value="ledger">Livro-razão</TabsTrigger>
        </TabsList>
        <TabsContent value="invoices"><InvoicesTable onOpen={openInvoice} onNew={canCreate ? () => setNewInvoice(true) : undefined} /></TabsContent>
        <TabsContent value="payments"><PaymentsTable period={period} onOpen={openInvoice} /></TabsContent>
        <TabsContent value="ledger"><LedgerTable period={period} onOpen={openInvoice} /></TabsContent>
      </Tabs>

      <InvoiceSheet invoiceId={invoiceId} onOpenChange={(o) => !o && openInvoice(null)} />
      <NewInvoiceDialog open={newInvoice} onOpenChange={setNewInvoice} defaultCompanyId={companyId} onCreated={openInvoice} />
      <NewEntryDialog open={newEntry} onOpenChange={setNewEntry} defaultCompanyId={companyId} />
    </div>
  )
}

function InvoicesTable({ onOpen, onNew }: { onOpen: (id: string) => void; onNew?: () => void }) {
  const { context } = useAuth()
  const { companyId } = useCompanyScope()
  const table = useTableState({ column: 'due_date', ascending: false })
  const [status, setStatus] = useState('')
  const query = useInvoices({ companyId, search: table.debouncedSearch, status, from: null, to: null, sort: table.sort, range: table.range })
  const showCompany = !companyId && (context?.is_ceo || (context?.companies.length ?? 0) > 1)

  const columns: Column<InvoiceRow>[] = [
    { key: 'number', header: 'Nº', sortKey: 'number', headClassName: 'hidden sm:table-cell', className: 'hidden sm:table-cell tabular text-muted-foreground w-16', cell: (i) => i.number },
    {
      key: 'customer', header: 'Cliente', sortKey: 'customer_name',
      cell: (i) => (
        <div className="min-w-0 max-w-[8rem] sm:max-w-xs lg:max-w-md">
          <p className="truncate font-medium">{i.customer_name ?? '—'}</p>
          <p className="truncate text-xs text-muted-foreground">{showCompany ? `${i.company_name} · ` : ''}{i.description}</p>
        </div>
      ),
    },
    {
      key: 'due', header: 'Vencimento', sortKey: 'due_date', className: 'tabular',
      cell: (i) => (
        <div>
          <p>{formatDate(i.due_date)}</p>
          {(i.days_overdue ?? 0) > 0 && <p className="text-xs text-destructive">{formatDays(i.days_overdue)}</p>}
          {Number(i.balance) > 0 && !['canceled', 'refunded'].includes(i.status ?? '') && <p className="text-xs text-muted-foreground sm:hidden">{formatCurrency(i.balance)}</p>}
        </div>
      ),
    },
    { key: 'total', header: 'Total', sortKey: 'total', headClassName: 'text-right hidden md:table-cell', className: 'text-right tabular hidden md:table-cell', cell: (i) => formatCurrency(i.total) },
    { key: 'balance', header: 'Saldo', sortKey: 'balance', headClassName: 'text-right hidden sm:table-cell', className: 'text-right tabular hidden sm:table-cell', cell: (i) => Number(i.balance) > 0 && !['canceled', 'refunded'].includes(i.status ?? '') ? formatCurrency(i.balance) : <span className="text-muted-foreground">—</span> },
    { key: 'status', header: 'Status', sortKey: 'effective_status', cell: (i) => <StatusBadge map={INVOICE_STATUS} status={i.effective_status} /> },
  ]

  const filtered = !!(table.debouncedSearch || status)
  return (
    <Card className="overflow-hidden">
      <TableToolbar>
        <SearchInput value={table.search} onChange={table.setSearch} placeholder="Buscar por cliente, descrição ou nº" className="sm:w-80" />
        <FilterSelect value={status} onChange={(v) => { setStatus(v); table.setPage(0) }} options={statusOptions(INVOICE_STATUS)} placeholder="Status" />
        <div className="sm:ml-auto">
          <ExportMenu permission="finance.export" params={{ report: 'list_invoices', companyId, filters: { status, search: table.debouncedSearch } }} />
        </div>
      </TableToolbar>
      <DataTable
        columns={columns}
        rows={query.data?.rows}
        isLoading={query.isLoading}
        error={query.error}
        onRetry={() => query.refetch()}
        sort={table.sort}
        onSort={table.toggleSort}
        rowKey={(i) => i.id!}
        onRowClick={(i) => onOpen(i.id!)}
        total={query.data?.total}
        page={table.page}
        pageSize={table.pageSize}
        onPageChange={table.setPage}
        empty={filtered
          ? <EmptyState title="Nenhuma fatura encontrada" description="Ajuste a busca ou os filtros." />
          : <EmptyState icon={<Receipt />} title="Nenhuma fatura" description="As faturas das assinaturas são geradas automaticamente. Você também pode emitir uma cobrança avulsa."
              action={onNew ? <Button onClick={onNew}><Plus /> Nova cobrança</Button> : undefined} />}
      />
    </Card>
  )
}

function PaymentsTable({ period, onOpen }: { period: PeriodValue; onOpen: (id: string) => void }) {
  const { companyId } = useCompanyScope()
  const table = useTableState({ column: 'paid_at', ascending: false })
  const [kind, setKind] = useState('')
  useEffect(() => table.setPage(0), [period.range.from, period.range.to]) // eslint-disable-line react-hooks/exhaustive-deps
  const query = usePayments({ companyId, kind, from: period.range.from, to: period.range.to, range: table.range })
  type Row = NonNullable<typeof query.data>['rows'][number]
  const columns: Column<Row>[] = [
    { key: 'date', header: 'Data', className: 'tabular', cell: (p) => formatDateTime(p.paid_at) },
    {
      key: 'invoice', header: 'Fatura',
      cell: (p) => (
        <div className="min-w-0 max-w-[10rem] sm:max-w-xs lg:max-w-md">
          <p className="truncate font-medium">#{(p.invoice as { number?: number } | null)?.number} · {(p.customer as { full_name?: string } | null)?.full_name ?? '—'}</p>
          <p className="truncate text-xs text-muted-foreground">{p.reason ?? p.notes ?? (p.invoice as { description?: string } | null)?.description}</p>
        </div>
      ),
    },
    { key: 'kind', header: 'Tipo', cell: (p) => p.kind === 'refund' ? <Badge variant="secondary">Estorno</Badge> : <Badge variant="success">Pagamento</Badge> },
    { key: 'method', header: 'Forma', headClassName: 'hidden md:table-cell', className: 'hidden md:table-cell', cell: (p) => <><MethodLabel method={p.method} />{p.source === 'gateway' ? ` · ${GATEWAY_LABELS[p.gateway_provider ?? ''] ?? p.gateway_provider}` : ''}</> },
    { key: 'amount', header: 'Valor', headClassName: 'text-right', className: 'text-right tabular', cell: (p) => <span className={p.kind === 'refund' ? 'text-destructive' : ''}>{p.kind === 'refund' ? '− ' : ''}{formatCurrency(p.amount)}</span> },
  ]
  return (
    <Card className="overflow-hidden">
      <TableToolbar>
        <FilterSelect value={kind} onChange={(v) => { setKind(v); table.setPage(0) }} options={[{ value: 'payment', label: 'Pagamentos' }, { value: 'refund', label: 'Estornos' }]} placeholder="Tipo" />
        <p className="text-xs text-muted-foreground sm:ml-auto">Registros imutáveis · {formatDate(period.range.from)} a {formatDate(period.range.to)}</p>
      </TableToolbar>
      <DataTable columns={columns} rows={query.data?.rows} isLoading={query.isLoading} error={query.error} onRetry={() => query.refetch()}
        rowKey={(p) => p.id} onRowClick={(p) => onOpen(p.invoice_id)} total={query.data?.total} page={table.page} pageSize={table.pageSize} onPageChange={table.setPage}
        empty={<EmptyState icon={<Wallet />} title="Nenhum pagamento no período" description="Recebimentos e estornos registrados aparecem aqui." />} />
    </Card>
  )
}

function LedgerTable({ period, onOpen }: { period: PeriodValue; onOpen: (id: string) => void }) {
  const { companyId } = useCompanyScope()
  const table = useTableState({ column: 'occurred_on', ascending: false })
  const [kind, setKind] = useState('')
  useEffect(() => table.setPage(0), [period.range.from, period.range.to]) // eslint-disable-line react-hooks/exhaustive-deps
  const query = useLedger({ companyId, kind, from: period.range.from, to: period.range.to, range: table.range })
  type Row = NonNullable<typeof query.data>['rows'][number]
  const columns: Column<Row>[] = [
    { key: 'date', header: 'Data', className: 'tabular', cell: (t) => formatDate(t.occurred_on) },
    { key: 'kind', header: 'Tipo', cell: (t) => <span className="whitespace-nowrap">{LEDGER_KIND_LABELS[t.kind] ?? t.kind}</span> },
    {
      key: 'desc', header: 'Descrição',
      cell: (t) => (
        <div className="min-w-0 max-w-[10rem] sm:max-w-xs lg:max-w-lg">
          <p className="truncate">{t.description}</p>
          <p className="truncate text-xs text-muted-foreground">{[t.category, t.reason, (t.actor as { full_name?: string } | null)?.full_name ?? (t.actor_id ? null : 'Sistema')].filter(Boolean).join(' · ')}</p>
        </div>
      ),
    },
    { key: 'in', header: 'Entrada', headClassName: 'text-right', className: 'text-right tabular text-success', cell: (t) => t.direction === 'in' ? formatCurrency(t.amount) : '' },
    { key: 'out', header: 'Saída', headClassName: 'text-right', className: 'text-right tabular text-destructive', cell: (t) => t.direction === 'out' ? formatCurrency(t.amount) : '' },
    { key: 'ref', header: 'Valor de referência', headClassName: 'text-right hidden md:table-cell', className: 'text-right tabular text-muted-foreground hidden md:table-cell', cell: (t) => t.direction === 'none' ? formatCurrency(t.amount) : '' },
  ]
  return (
    <Card className="overflow-hidden">
      <TableToolbar>
        <FilterSelect value={kind} onChange={(v) => { setKind(v); table.setPage(0) }} options={Object.entries(LEDGER_KIND_LABELS).map(([value, label]) => ({ value, label }))} placeholder="Tipo" className="sm:w-52" />
        <p className="text-xs text-muted-foreground sm:ml-auto">Livro-razão append-only: nenhum lançamento é alterado ou apagado.</p>
      </TableToolbar>
      <DataTable columns={columns} rows={query.data?.rows} isLoading={query.isLoading} error={query.error} onRetry={() => query.refetch()}
        rowKey={(t) => t.id} onRowClick={(t) => t.invoice_id && onOpen(t.invoice_id)} total={query.data?.total} page={table.page} pageSize={table.pageSize} onPageChange={table.setPage}
        empty={<EmptyState title="Nenhum lançamento no período" description="Emissões, recebimentos, estornos, receitas e despesas aparecem aqui." />} />
    </Card>
  )
}

function NewEntryDialog({ open, onOpenChange, defaultCompanyId }: { open: boolean; onOpenChange: (o: boolean) => void; defaultCompanyId: string | null }) {
  const { companiesWith } = useAuth()
  const add = useAddFinancialEntry()
  const [companyId, setCompanyId] = useState('')
  const [kind, setKind] = useState<'income' | 'expense'>('expense')
  const [amount, setAmount] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState('')
  const [date, setDate] = useState(todaySP())
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    const companies = companiesWith('finance.create')
    setCompanyId(defaultCompanyId ?? (companies.length === 1 ? companies[0].company_id : ''))
    setKind('expense'); setAmount(''); setDescription(''); setCategory(''); setDate(todaySP()); setError(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultCompanyId])
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const value = parseMoney(amount)
    if (!companyId) return setError('Selecione a empresa.')
    if (!(value > 0)) return setError('Informe um valor maior que zero.')
    if (description.trim().length < 2) return setError('Informe a descrição.')
    try {
      await add.mutateAsync({ company_id: companyId, kind, amount: value, description: description.trim(), category: category.trim() || null, occurred_on: date, notes: null })
      toast.success(kind === 'expense' ? 'Despesa lançada' : 'Receita lançada')
      onOpenChange(false)
    } catch (err) { setError(getErrorMessage(err)) }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => !add.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Lançamento avulso</DialogTitle>
          <DialogDescription>Receitas e despesas fora das faturas. Lançamentos não podem ser editados depois.</DialogDescription>
        </DialogHeader>
        <form id="entry-form" onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
          {!defaultCompanyId && <CompanyField permission="finance.create" value={companyId} onChange={setCompanyId} />}
          <FormField label="Tipo" htmlFor="en-kind" required>
            <Select value={kind} onValueChange={(v) => setKind(v as 'income' | 'expense')}>
              <SelectTrigger id="en-kind"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="expense">Despesa</SelectItem><SelectItem value="income">Receita</SelectItem></SelectContent>
            </Select>
          </FormField>
          <FormField label="Valor (R$)" htmlFor="en-amount" required><Input id="en-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0,00" /></FormField>
          <FormField label="Descrição" htmlFor="en-desc" required className="sm:col-span-2"><Input id="en-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} /></FormField>
          <FormField label="Categoria" htmlFor="en-cat"><Input id="en-cat" value={category} onChange={(e) => setCategory(e.target.value)} maxLength={80} placeholder="Ex.: Infraestrutura" /></FormField>
          <FormField label="Data" htmlFor="en-date" required><Input id="en-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
          {error && <p role="alert" className="text-sm text-destructive sm:col-span-2">{error}</p>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={add.isPending}>Cancelar</Button>
          <Button type="submit" form="entry-form" loading={add.isPending}>Lançar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
