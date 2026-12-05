import { CalendarRange } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { PERIOD_LABELS, presetRange, type DateRange, type PeriodPreset } from '@/lib/dates'

export interface PeriodValue {
  preset: PeriodPreset
  range: DateRange
}

export function defaultPeriod(preset: Exclude<PeriodPreset, 'custom'> = 'month'): PeriodValue {
  return { preset, range: presetRange(preset) }
}

export function PeriodFilter({ value, onChange }: { value: PeriodValue; onChange: (v: PeriodValue) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        value={value.preset}
        onValueChange={(p) => {
          const preset = p as PeriodPreset
          onChange({ preset, range: preset === 'custom' ? value.range : presetRange(preset) })
        }}
      >
        <SelectTrigger className="w-44" aria-label="Período">
          <CalendarRange className="size-4 text-muted-foreground" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(PERIOD_LABELS) as PeriodPreset[]).map((p) => (
            <SelectItem key={p} value={p}>{PERIOD_LABELS[p]}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {value.preset === 'custom' && (
        <div className="flex items-center gap-1.5">
          <Input type="date" className="w-38" value={value.range.from} max={value.range.to} aria-label="Data inicial"
            onChange={(e) => e.target.value && onChange({ preset: 'custom', range: { ...value.range, from: e.target.value } })} />
          <span className="text-xs text-muted-foreground">até</span>
          <Input type="date" className="w-38" value={value.range.to} min={value.range.from} aria-label="Data final"
            onChange={(e) => e.target.value && onChange({ preset: 'custom', range: { ...value.range, to: e.target.value } })} />
        </div>
      )}
    </div>
  )
}
