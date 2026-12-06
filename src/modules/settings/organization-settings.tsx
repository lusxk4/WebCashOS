import { useEffect, useRef, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Building2, ImagePlus, ScrollText, ShieldCheck, Users } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { FormField } from '@/components/shared/form-field'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { getErrorMessage } from '@/lib/errors'
import { formatDateTime, formatDocument, formatPhone, onlyDigits } from '@/lib/format'
import { LOGO_BUCKET, publicLogoUrl } from '@/lib/storage'
import { supabase } from '@/lib/supabase'
import { optionalCNPJ, optionalEmail, optionalPhone } from '@/lib/validators'
import { LOGO_MAX_BYTES, LOGO_TYPES } from '@/modules/companies/api'
import { updateSystemSetting, useInvalidateSettings, type OrganizationSettings } from './api'

const schema = z.object({
  name: z.string().trim().min(2, 'Mínimo de 2 caracteres').max(120),
  legal_name: z.string().trim().max(160),
  cnpj: optionalCNPJ,
  contact_email: optionalEmail,
  contact_phone: optionalPhone,
  website: z.string().trim().refine((v) => v === '' || /^https:\/\/\S+$/.test(v), 'Use um endereço https://').refine((v) => v.length <= 200, 'Muito longo'),
  brand_color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida (#RRGGBB)'),
})
type Values = z.infer<typeof schema>

export function OrganizationSettingsCard({ value, updatedAt }: { value: OrganizationSettings | undefined; updatedAt?: string }) {
  const invalidate = useInvalidateSettings()
  const fileRef = useRef<HTMLInputElement>(null)
  const [logo, setLogo] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [removeLogo, setRemoveLogo] = useState(false)
  const form = useForm<Values>({ resolver: zodResolver(schema) })

  useEffect(() => {
    if (!value) return
    form.reset({
      name: value.name ?? '', legal_name: value.legal_name ?? '', cnpj: value.cnpj ? formatDocument(value.cnpj) : '',
      contact_email: value.contact_email ?? '', contact_phone: value.contact_phone ? formatPhone(value.contact_phone) : '',
      website: value.website ?? '', brand_color: value.brand_color ?? '#4f46e5',
    })
    setLogo(null); setPreview(null); setRemoveLogo(false)
  }, [value, form])
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  const pick = (file: File | undefined) => {
    if (!file) return
    if (!LOGO_TYPES.includes(file.type)) return toast.error('Formato não suportado. Use PNG, JPG ou WEBP.')
    if (file.size > LOGO_MAX_BYTES) return toast.error('O logotipo deve ter no máximo 2 MB.')
    setLogo(file); setPreview(URL.createObjectURL(file)); setRemoveLogo(false)
  }

  const onSubmit = form.handleSubmit(async (v) => {
    try {
      let logoPath = removeLogo ? null : (value?.logo_path ?? null)
      if (logo) {
        const ext = logo.type === 'image/png' ? 'png' : logo.type === 'image/webp' ? 'webp' : 'jpg'
        const path = `webcash/logo-${Date.now()}.${ext}`
        const { error } = await supabase.storage.from(LOGO_BUCKET).upload(path, logo, { contentType: logo.type, upsert: false, cacheControl: '31536000' })
        if (error) throw error
        logoPath = path
      }
      const res = await updateSystemSetting('organization', {
        name: v.name, legal_name: v.legal_name, cnpj: onlyDigits(v.cnpj), contact_email: v.contact_email,
        contact_phone: onlyDigits(v.contact_phone), website: v.website, brand_color: v.brand_color, logo_path: logoPath,
      })
      // Remove o arquivo antigo depois que a nova configuração foi gravada.
      const old = value?.logo_path
      if (old && old !== logoPath) await supabase.storage.from(LOGO_BUCKET).remove([old])
      toast.success(res.changed === false ? 'Nenhuma alteração' : 'Dados da WebCash atualizados')
      invalidate()
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  })

  const shownLogo = preview ?? (removeLogo ? null : publicLogoUrl(value?.logo_path))
  const err = form.formState.errors
  return (
    <div className="space-y-5">
      <Card>
        <form onSubmit={onSubmit} noValidate>
          <CardHeader>
            <CardTitle>Dados da WebCash</CardTitle>
            <CardDescription>Identidade da holding exibida na plataforma e nos relatórios exportados.{updatedAt && ` Última alteração em ${formatDateTime(updatedAt)}.`}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex items-center gap-4">
              {shownLogo
                ? <img src={shownLogo} alt="Logotipo da WebCash" className="size-16 rounded-lg border bg-white object-contain" />
                : <div className="flex size-16 items-center justify-center rounded-lg border bg-muted text-muted-foreground"><Building2 className="size-6" /></div>}
              <div className="flex flex-wrap gap-2">
                <input ref={fileRef} type="file" accept={LOGO_TYPES.join(',')} className="hidden" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = '' }} />
                <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()}><ImagePlus /> {shownLogo ? 'Trocar logotipo' : 'Enviar logotipo'}</Button>
                {logo && <Button type="button" variant="ghost" size="sm" onClick={() => { setLogo(null); setPreview(null) }}>Descartar</Button>}
                {!logo && value?.logo_path && !removeLogo && <Button type="button" variant="ghost" size="sm" onClick={() => setRemoveLogo(true)}>Remover</Button>}
                <p className="w-full text-xs text-muted-foreground">PNG, JPG ou WEBP, até 2 MB.</p>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="Nome" htmlFor="org-name" error={err.name?.message} required><Input id="org-name" {...form.register('name')} /></FormField>
              <FormField label="Razão social" htmlFor="org-legal" error={err.legal_name?.message}><Input id="org-legal" {...form.register('legal_name')} /></FormField>
              <FormField label="CNPJ" htmlFor="org-cnpj" error={err.cnpj?.message}><Input id="org-cnpj" inputMode="numeric" {...form.register('cnpj')} /></FormField>
              <FormField label="E-mail de contato" htmlFor="org-email" error={err.contact_email?.message}><Input id="org-email" type="email" {...form.register('contact_email')} /></FormField>
              <FormField label="Telefone" htmlFor="org-phone" error={err.contact_phone?.message}><Input id="org-phone" inputMode="tel" {...form.register('contact_phone')} /></FormField>
              <FormField label="Site" htmlFor="org-site" error={err.website?.message}><Input id="org-site" placeholder="https://" {...form.register('website')} /></FormField>
              <FormField label="Cor da identidade visual" htmlFor="org-color" error={err.brand_color?.message}>
                <div className="flex gap-2">
                  <input type="color" aria-label="Escolher cor" className="h-9 w-12 cursor-pointer rounded-md border bg-transparent p-1"
                    value={/^#[0-9a-fA-F]{6}$/.test(form.watch('brand_color') ?? '') ? form.watch('brand_color') : '#4f46e5'}
                    onChange={(e) => form.setValue('brand_color', e.target.value, { shouldDirty: true, shouldValidate: true })} />
                  <Input id="org-color" className="font-mono" {...form.register('brand_color')} />
                </div>
              </FormField>
            </div>
          </CardContent>
          <CardFooter className="justify-end border-t pt-4">
            <Button type="submit" loading={form.formState.isSubmitting} disabled={!value}>Salvar dados</Button>
          </CardFooter>
        </form>
      </Card>

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { to: '/empresas', icon: Building2, title: 'Empresas', text: 'Criar, editar e excluir empresas do grupo.' },
          { to: '/funcionarios', icon: Users, title: 'Usuários e permissões', text: 'Convites, papéis e permissões por empresa.' },
          { to: '/auditoria', icon: ScrollText, title: 'Logs de auditoria', text: 'Histórico imutável de ações e acessos.' },
        ].map((l) => (
          <Link key={l.to} to={l.to} className="group rounded-xl border bg-card p-4 transition-colors hover:border-primary/40 hover:bg-muted/40">
            <l.icon className="mb-2 size-5 text-primary" />
            <p className="text-sm font-medium">{l.title}</p>
            <p className="text-xs text-muted-foreground">{l.text}</p>
          </Link>
        ))}
      </div>
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="size-3.5" /> A preferência de tema e a senha especial de confirmação ficam em <Link to="/conta" className="underline underline-offset-2">Minha conta</Link>.</p>
    </div>
  )
}
