import { describe, expect, it } from 'vitest'
import { documentType, isValidCNPJ, isValidCPF, isValidPhone, passwordSchema } from './validators'
import { formatCurrency, formatDate, formatDocument, formatPhone, parseCurrencyInput } from './format'
import { presetRange, todaySP } from './dates'

describe('documentos', () => {
  it('valida CPF', () => {
    expect(isValidCPF('529.982.247-25')).toBe(true)
    expect(isValidCPF('52998224725')).toBe(true)
    expect(isValidCPF('111.111.111-11')).toBe(false)
    expect(isValidCPF('123.456.789-00')).toBe(false)
  })
  it('valida CNPJ', () => {
    expect(isValidCNPJ('11.222.333/0001-81')).toBe(true)
    expect(isValidCNPJ('11222333000182')).toBe(false)
    expect(isValidCNPJ('00.000.000/0000-00')).toBe(false)
  })
  it('detecta tipo', () => {
    expect(documentType('529.982.247-25')).toBe('cpf')
    expect(documentType('11.222.333/0001-81')).toBe('cnpj')
    expect(documentType('123')).toBeNull()
  })
  it('telefone', () => {
    expect(isValidPhone('(11) 98765-4321')).toBe(true)
    expect(isValidPhone('1234')).toBe(false)
  })
})

describe('formatação PT-BR', () => {
  it('moeda', () => {
    expect(formatCurrency(1234.5).replace(/\s/g, ' ')).toBe('R$ 1.234,50')
    expect(formatCurrency('99.90').replace(/\s/g, ' ')).toBe('R$ 99,90')
  })
  it('datas DD/MM/AAAA sem deslocamento de fuso', () => {
    expect(formatDate('2026-01-31')).toBe('31/01/2026')
    // 02:30 UTC de 01/02 ainda é 31/01 em São Paulo
    expect(formatDate('2026-02-01T02:30:00Z')).toBe('31/01/2026')
  })
  it('documentos e telefones', () => {
    expect(formatDocument('52998224725')).toBe('529.982.247-25')
    expect(formatDocument('11222333000181')).toBe('11.222.333/0001-81')
    expect(formatPhone('11987654321')).toBe('(11) 98765-4321')
  })
  it('entrada de moeda', () => {
    expect(parseCurrencyInput('1.234,56')).toBe(1234.56)
    expect(parseCurrencyInput('R$ 10')).toBe(10)
    expect(parseCurrencyInput('99.9')).toBe(99.9)
  })
})

describe('datas em America/Sao_Paulo', () => {
  it('hoje considera o fuso de São Paulo', () => {
    expect(todaySP(new Date('2026-03-01T02:00:00Z'))).toBe('2026-02-28')
    expect(todaySP(new Date('2026-03-01T03:30:00Z'))).toBe('2026-03-01')
  })
  it('períodos', () => {
    expect(presetRange('month', '2026-02-10')).toEqual({ from: '2026-02-01', to: '2026-02-28' })
    expect(presetRange('prev_month', '2026-01-10')).toEqual({ from: '2025-12-01', to: '2025-12-31' })
    expect(presetRange('7d', '2026-01-03')).toEqual({ from: '2025-12-28', to: '2026-01-03' })
    expect(presetRange('12m', '2026-05-20')).toEqual({ from: '2025-06-01', to: '2026-05-20' })
  })
})

describe('política de senha', () => {
  it('exige complexidade', () => {
    expect(passwordSchema.safeParse('curta').success).toBe(false)
    expect(passwordSchema.safeParse('semsimbolo123A').success).toBe(false)
    expect(passwordSchema.safeParse('Senha#Forte123').success).toBe(true)
  })
})
