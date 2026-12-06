import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { useQuery } from '@tanstack/react-query'
import { ImagePlus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { FormField } from '@/components/shared/form-field'
import { CompanyAvatar } from '@/components/shared/company-avatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { supabase } from '@/lib/supabase'
import { getErrorMessage } from '@/lib/errors'
import { formatDocument, onlyDigits } from '@/lib/format'
import { todaySP } from '@/lib/dates'
import { emptyToNull, optionalCNPJ } from '@/lib/validators'
import { LOGO_MAX_BYTES, LOGO_TYPES, removeLogo, useSaveCompany, type Company } from './api'

export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

const schema = z.object({
  name: z.string().trim().min(2, 'Informe o nome da empresa').max(120, 'Máximo de 120 caracteres'),
  slug: z.string().trim().min(2, 'Informe o identificador').max(60)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use apenas letras minúsculas, números e hífens'),
  cnpj: optionalCNPJ,
  segment: z.string().trim().max(80),
  founded_on: z.string().refine((v) => v === '' || v <= todaySP(), 'A data de fundação não pode ser futura'),
  description: z.string().trim().max(1000, 'Máximo de 1000 caracteres'),
  status: z.enum(['active', 'inactive']),
  owner_user_id: z.string(),
})
type FormValues = z.infer<typeof schema>

export function CompanyFormDialog({ open, onOpenChange, company, onSaved }: {
  open: boolean
  onOpenChange: (o: boolean) => void
  company?: Company | null
  onSaved?: (id: string) => void
}) {
  const editing = !!company
  const save = useSaveCompany()
  const [logo, setLogo] = useState<File | null>(null)
  const [logoPreview, setLogoPreview] = useState<string | null>(null)
  const [slugTouched, setSlugTouched] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const form = useForm<FormValues>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (!open) return
    form.reset({
      name: company?.name ?? '',
      slug: company?.slug ?? '',
      cnpj: company?.cnpj ? formatDocument(company.cnpj) : '',
      segment: company?.segment ?? '',
      founded_on: company?.founded_on ?? '',
      description: company?.description ?? '',
      status: (company?.status === 'inactive' ? 'inactive' : 'active'),
      owner_user_id: company?.owner_user_id ?? '',
    })
    setSlugTouched(editing)
    setLogo(null)
    setLogoPreview(null)
  }, [open, company, editing, form])

  useEffect(() => () => { if (logoPreview) URL.revokeObjectURL(logoPreview) }, [logoPreview])

  const members = useQuery({
    queryKey: ['companies', 'owner-options', company?.id],
    enabled: open && editing,
    queryFn: async () => {
      const { data, error } = await supabase.from('members_overview').select('user_id, full_name, email').eq('company_id', company!.id).eq('status', 'active').order('full_name')
      if (error) throw error
      return data
    },
  })

  const name = form.watch('name')
  useEffect(() => {
    if (!slugTouched) form.setValue('slug', slugify(name ?? ''), { shouldValidate: !!name })
  }, [name, slugTouched, form])

  const onPickLogo = (file: File | undefined) => {
    if (!file) return
    if (!LOGO_TYPES.includes(file.type)) return toast.error('Formato não suportado. Use PNG, JPG ou WEBP.')
    if (file.size > LOGO_MAX_BYTES) return toast.error('O logotipo deve ter no máximo 2 MB.')
    setLogo(file)
    setLogoPreview(URL.createObjectURL(file))
  }

  const onSubmit = form.handleSubmit(async (v) => {
    try {
      const id = await save.mutateAsync({
        id: company?.id,
        logo,
        values: {
          name: v.name.trim(),
          slug: v.slug,
          cnpj: emptyToNull(onlyDigits(v.cnpj)),
          segment: emptyToNull(v.segment),
          founded_on: emptyToNull(v.founded_on),
          description: emptyToNull(v.description),
          status: v.status,
          owner_user_id: emptyToNull(v.owner_user_id),
        },
      })
      toast.success(editing ? 'Empresa atualizada' : 'Empresa criada', {
        description: editing ? undefined : 'Configurações, formas de pagamento e departamentos iniciais foram criados.',
      })
      onOpenChange(false)
      onSaved?.(id)
    } catch (e) {
      const err = e as { code?: string; message?: string }
      if (err.code === '23505' && /slug/.test(err.message ?? '')) form.setError('slug', { message: 'Este identificador já está em uso' })
      else if (err.code === '23505' && /cnpj/.test(err.message ?? '')) form.setError('cnpj', { message: 'Este CNPJ já está cadastrado' })
      else toast.error(getErrorMessage(e))
    }
  })

  const errors = form.formState.errors
  const currentLogo = logoPreview ?? null

  return (
    <Dialog open={open} onOpenChange={(o) => !save.isPending && onOpenChange(o)}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? 'Editar empresa' : 'Nova empresa'}</DialogTitle>
          <DialogDescription>
            {editing ? 'Atualize os dados cadastrais da empresa.' : 'A empresa já nasce com configurações, formas de pagamento e departamentos padrão.'}
          </DialogDescription>
        </DialogHeader>
        <form id="company-form" onSubmit={onSubmit} className="grid max-h-[65vh] gap-4 overflow-y-auto px-0.5 sm:grid-cols-2" noValidate>
          <div className="flex items-center gap-4 sm:col-span-2">
            {currentLogo ? (
              <img src={currentLogo} alt="Pré-visualização do logotipo" className="size-14 rounded-lg border object-contain" />
            ) : (
              <CompanyAvatar name={name || 'Empresa'} logoPath={company?.logo_path} className="size-14 rounded-lg text-sm" />
            )}
            <div className="flex flex-wrap gap-2">
              <input ref={fileRef} type="file" accept={LOGO_TYPES.join(',')} className="hidden" onChange={(e) => { onPickLogo(e.target.files?.[0]); e.target.value = '' }} />
              <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}><ImagePlus /> {company?.logo_path || logo ? 'Trocar logotipo' : 'Enviar logotipo'}</Button>
              {logo && <Button type="button" variant="ghost" size="sm" onClick={() => { setLogo(null); setLogoPreview(null) }}>Descartar</Button>}
              {!logo && company?.logo_path && (
                <Button type="button" variant="ghost" size="sm" onClick={async () => {
                  try { await removeLogo(company); toast.success('Logotipo removido'); save.reset(); onSaved?.(company.id) } catch (e) { toast.error(getErrorMessage(e)) }
                }}><Trash2 /> Remover</Button>
              )}
              <p className="w-full text-xs text-muted-foreground">PNG, JPG ou WEBP, até 2 MB.</p>
            </div>
          </div>

          <FormField label="Nome" htmlFor="c-name" required error={errors.name?.message}>
            <Input id="c-name" autoFocus {...form.register('name')} placeholder="Ex.: Promoforia" />
          </FormField>
          <FormField label="Identificador (slug)" htmlFor="c-slug" required error={errors.slug?.message} hint="Usado em URLs e integrações">
            <Input id="c-slug" {...form.register('slug', { onChange: () => setSlugTouched(true) })} className="font-mono text-[13px]" />
          </FormField>
          <FormField label="CNPJ" htmlFor="c-cnpj" error={errors.cnpj?.message}>
            <Input id="c-cnpj" inputMode="numeric" placeholder="00.000.000/0000-00"
              {...form.register('cnpj', { onChange: (e) => form.setValue('cnpj', formatDocument(onlyDigits(e.target.value).slice(0, 14))) })} />
          </FormField>
          <FormField label="Segmento" htmlFor="c-segment" error={errors.segment?.message}>
            <Input id="c-segment" {...form.register('segment')} placeholder="Ex.: Academias" />
          </FormField>
          <FormField label="Data de fundação" htmlFor="c-founded" error={errors.founded_on?.message}>
            <Input id="c-founded" type="date" max={todaySP()} {...form.register('founded_on')} />
          </FormField>
          <FormField label="Status" htmlFor="c-status">
            <Select value={form.watch('status')} onValueChange={(v) => form.setValue('status', v as 'active' | 'inactive')}>
              <SelectTrigger id="c-status"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Ativa</SelectItem>
                <SelectItem value="inactive">Inativa</SelectItem>
              </SelectContent>
            </Select>
          </FormField>
          {editing && (
            <FormField label="Responsável" htmlFor="c-owner" className="sm:col-span-2" hint="Somente funcionários ativos da empresa">
              <Select value={form.watch('owner_user_id') || 'none'} onValueChange={(v) => form.setValue('owner_user_id', v === 'none' ? '' : v)}>
                <SelectTrigger id="c-owner"><SelectValue placeholder="Sem responsável" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Sem responsável</SelectItem>
                  {(members.data ?? []).map((m) => (
                    <SelectItem key={m.user_id!} value={m.user_id!}>{m.full_name}{m.email ? ` · ${m.email}` : ''}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>
          )}
          <FormField label="Descrição" htmlFor="c-desc" className="sm:col-span-2" error={errors.description?.message}>
            <Textarea id="c-desc" rows={3} {...form.register('description')} placeholder="Resumo do negócio" />
          </FormField>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={save.isPending}>Cancelar</Button>
          <Button type="submit" form="company-form" loading={save.isPending}>{editing ? 'Salvar alterações' : 'Criar empresa'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
