import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { initials } from '@/lib/format'
import { publicLogoUrl } from '@/lib/storage'
import { cn } from '@/lib/utils'

export function CompanyAvatar({ name, logoPath, className }: { name: string; logoPath?: string | null; className?: string }) {
  const url = publicLogoUrl(logoPath)
  return (
    <Avatar className={cn('size-7 rounded-md', className)}>
      {url && <AvatarImage src={url} alt={`Logotipo ${name}`} className="object-contain" />}
      <AvatarFallback className="rounded-md text-[10px]">{initials(name)}</AvatarFallback>
    </Avatar>
  )
}
