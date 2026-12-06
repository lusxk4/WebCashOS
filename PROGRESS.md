# PROGRESS — WebCash OS

Última atualização: Fase 3 concluída.

## Status das fases

| Fase | Status | Observações |
|---|---|---|
| 1 — Fundação | ✅ Concluída | Schema completo, RBAC, RLS, auditoria, auth/MFA, layout, tema, testes |
| 2 — Gestão empresarial | ✅ Concluída | Empresas, exclusão protegida, funcionários/convites, roles, dashboard do CEO |
| 3 — CRM | ✅ Concluída | Clientes, linha do tempo, notas/interações, produtos e planos |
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

## Fase 2 — entregue
- Migrations `20261205001000_companies.sql`, `..1100_members_roles.sql`, `..1200_billing_core_dashboard.sql`:
  estrutura inicial automática (configurações, 4 formas de pagamento, 4 departamentos, notificação ao CEO),
  `company_impact_summary`, `delete_company` / `restore_company` / `purge_company` (step-up completo no
  servidor), convites (`invite_member`, validade de 7 dias), `update_member`, `set_member_status`,
  `remove_member` (reautenticação), `save_role`/`delete_role` com anti-escalonamento, view
  `members_overview`, `private.next_billing_date`, `private.monthly_amount`, RPCs do dashboard
  (`dashboard_overview`, `dashboard_timeseries`, `dashboard_company_cards`) com agregação no banco.
- Edge Function `invite-employee`: valida permissão no banco, rate limit (30/h), cria a conta no Auth
  quando necessário e envia o e-mail de convite (link `token_hash`).
- Frontend: dashboard executivo (KPIs, filtro de período, 6 gráficos com alternância para tabela,
  cards por empresa), Empresas (listagem com busca/filtro/ordenação/paginação no servidor, criação e
  edição com logotipo, ativar/desativar, exclusão protegida com impacto + nome + senha especial +
  TOTP, restauração, exclusão definitiva após o prazo), página da empresa (visão geral, funcionários,
  configurações de cobrança, formas de pagamento, departamentos, atividade auditada), Funcionários
  (convite, reenvio, edição, suspensão, remoção) e Roles (matriz módulo × ação).
- Testes: pgTAP `04_companies_lifecycle`, `05_members_roles`, `06_billing_dashboard`; E2E
  `02-companies-employees` (CEO cria empresa → estrutura inicial; convite por e-mail → convidado vê só
  o liberado; acesso negado auditado; suspensão; role personalizada; exclusão protegida e restauração;
  responsividade).

## Fase 3 — entregue
- Migration `20261205001300_crm.sql`: linha do tempo automática por trigger (cadastro, status, produto,
  início de contrato, alterações cadastrais, arquivamento, anonimização), documento normalizado (só
  dígitos, tipo derivado), responsável comercial obrigatoriamente funcionário ativo, `archive_customer` /
  `restore_customer` (exige `customers.delete`; bloqueia com assinatura ativa), bloqueio de edição de
  cliente anonimizado, `company_member_options`, view `customers_overview` (security_invoker).
- Frontend: Clientes (busca por nome/e-mail/telefone/documento, filtros de status e produto,
  arquivados, ordenação e paginação no servidor), cadastro/edição com validação de CPF/CNPJ, detalhe
  com dados, linha do tempo, registro de notas e interações, assinaturas e faturas do cliente
  (conforme permissão); Produtos e planos (frequências semanal, quinzenal, mensal, trimestral,
  semestral, anual e personalizada; equivalência mensal para MRR; ativar/desativar/arquivar).
- Testes: pgTAP `07_crm` (33 asserções); E2E `03-crm`.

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
- **Multa limitada a 2% na interface** (CDC, art. 52); o banco aceita até 20% para contratos B2B
  ajustados manualmente pelo CEO via SQL, se necessário. Juros de mora informados ao mês, aplicados
  pro rata dia (implementação na Fase 4).
- **Roles-modelo globais** (`company_id` nulo) só podem ser editadas pelo CEO e valem para todas as
  empresas; demais usuários criam roles personalizadas da própria empresa, limitadas às permissões
  que possuem.
- **Exclusão de empresa vira `archived` + `deleted_at`**; a restauração devolve como `inactive` para o
  CEO revisar antes de reativar. A exclusão definitiva anonimiza dados pessoais e preserva o financeiro.
- **MRR**: assinaturas `active` e `past_due`, normalizadas para o mês médio (semanal × 52/12, diária × 365/12,
  anual ÷ 12, divididas pelo `interval_count`); trial e pausadas não entram.
- **Produtos e planos ficam em Clientes → aba "Produtos e planos"** (o menu do CEO definido no escopo
  não tem item próprio); exigem `products.view`.
- **Status "Inadimplente" não é escolhido manualmente**: será atribuído pelo financeiro (Fase 4).
- **Timeline imutável**: só notas e interações podem ser inseridas pela API, sempre em nome do próprio
  usuário; eventos de sistema vêm de triggers.
- Logotipos: bucket público somente leitura; escrita só CEO; SVG bloqueado (risco de script).

## Configurações externas pendentes (produção)
- [ ] Criar projeto Supabase e rodar `supabase link` + `supabase db push`.
- [ ] Auth (painel): desativar signups; senha mínima 10 + requisitos; habilitar MFA TOTP;
      Site URL e Redirect URLs do domínio de produção; colar os templates de
      `supabase/templates/*.html` (convite e recuperação usam `token_hash`).
- [ ] SMTP próprio no Auth (o SMTP padrão do Supabase tem limite baixo de envio).
- [ ] Executar `supabase/bootstrap/create_ceo.sql` (papel postgres) para o primeiro CEO.
- [ ] Variáveis do frontend: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
