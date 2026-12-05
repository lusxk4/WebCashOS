# PROGRESS — WebCash OS

Última atualização: Fase 1 concluída.

## Status das fases

| Fase | Status | Observações |
|---|---|---|
| 1 — Fundação | ✅ Concluída | Schema completo, RBAC, RLS, auditoria, auth/MFA, layout, tema, testes |
| 2 — Gestão empresarial | ⏳ Pendente | |
| 3 — CRM | ⏳ Pendente | |
| 4 — Financeiro | ⏳ Pendente | |
| 5 — Gestão avançada | ⏳ Pendente | |
| 6 — Segurança e validação final | ⏳ Pendente | |

## Fase 1 — entregue
- `docs/ARCHITECTURE.md`: ER (Mermaid), matriz de permissões, RLS, auth/MFA, cobranças, webhooks.
- Migrations `supabase/migrations/2026120500{0100..0900}`: extensões, schemas `public`/`private`,
  todas as tabelas do modelo, FKs compostas `(company_id, id)`, índices, CHECKs, triggers de
  `updated_at`, `company_id` imutável, append-only, auditoria por trigger, catálogo de permissões,
  roles modelo, RLS com policy explícita por operação, bucket de logotipos, Realtime.
- Funções de autorização: `private.is_ceo()` (exige aal2), `has_permission`, `allowed_company_ids`,
  `get_my_context`, senha especial do CEO (bcrypt + bloqueio), bootstrap do CEO via SQL.
- Frontend: Vite + React + TS + Tailwind v4 + componentes no padrão shadcn/ui; login, recuperação de
  senha, convite, MFA obrigatório (TOTP), conta/segurança (perfil, tema, senha, autenticadores, senha
  especial), notificações em tempo real, layout com sidebar recolhível, seletor de empresa, tema
  claro/escuro persistido por usuário.
- Testes: pgTAP (cobertura de RLS, isolamento A×B em todas as tabelas multiempresa, permissões,
  imutabilidade, auditoria, MFA do CEO, senha especial), Vitest (datas de cobrança, MRR, status,
  inadimplência, validadores, formatação), E2E Playwright (login, MFA, tema, responsividade).

## Decisões tomadas
- **Domínios com `text + CHECK`** em vez de enums (evolução sem migrações destrutivas).
- **Funcionário = `company_memberships`** (sem tabela `employees`). Convites usam o próprio vínculo
  (`status = 'invited'`, `invite_expires_at`), sem tabela extra.
- **Notificações com uma linha por destinatário** (escopo trivial por RLS e Realtime filtrável).
- **Falhas de step-up retornam `{ok:false}`** em vez de exceção, para persistir contador/auditoria.
- **Segredos de gateways em secrets das Edge Functions** (`supabase secrets set`), não no banco. A
  tabela `integrations` tem CHECK que impede chaves como `api_key`/`secret` no `config`.
- **Cadastro público desativado** (`enable_signup = false`); entrada só por convite ou bootstrap.
- **Links de e-mail com `token_hash`** consumidos só após clique em "Continuar" (anti-scanner).
- **Inadimplência por faixas**: 1–2, 3–6, 7–14, 15–30 e mais de 30 dias.
- Logotipos: bucket público somente leitura; escrita só CEO; SVG bloqueado (risco de script).

## Configurações externas pendentes (produção)
- [ ] Criar projeto Supabase e rodar `supabase link` + `supabase db push`.
- [ ] Auth (painel): desativar signups; senha mínima 10 + requisitos; habilitar MFA TOTP;
      Site URL e Redirect URLs do domínio de produção; colar os templates de
      `supabase/templates/*.html` (convite e recuperação usam `token_hash`).
- [ ] SMTP próprio no Auth (o SMTP padrão do Supabase tem limite baixo de envio).
- [ ] Executar `supabase/bootstrap/create_ceo.sql` (papel postgres) para o primeiro CEO.
- [ ] Variáveis do frontend: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
