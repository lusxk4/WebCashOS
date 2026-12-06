# PROGRESS — WebCash OS

Última atualização: Fase 6 concluída — todas as fases entregues. Pendências restantes: apenas as
configurações externas de produção e os itens listados em "Não implementado nesta versão".

## Status das fases

| Fase | Status | Observações |
|---|---|---|
| 1 — Fundação | ✅ Concluída | Schema completo, RBAC, RLS, auditoria, auth/MFA, layout, tema, testes |
| 2 — Gestão empresarial | ✅ Concluída | Empresas, exclusão protegida, funcionários/convites, roles, dashboard do CEO |
| 3 — CRM | ✅ Concluída | Clientes, linha do tempo, notas/interações, produtos e planos |
| 4 — Financeiro | ✅ Concluída | Assinaturas, faturas, pagamentos/estornos, livro-razão, cobrança diária, inadimplência, webhooks |
| 5 — Gestão avançada | ✅ Concluída | Relatórios + exportação no servidor, notificações, auditoria, integrações, configurações, LGPD, retenção |
| 6 — Segurança e validação final | ✅ Concluída | Revisão de RLS/privilégios, CSP e cabeçalhos, segredos, code splitting, README, suíte completa verde |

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

## Fase 4 — entregue
- Migration `20261205001400_finance.sql`:
  - Escrita direta em `subscriptions`/`invoices` revogada: tudo passa por RPCs `SECURITY DEFINER` com
    checagem de permissão (`create_subscription`, `update_subscription`, `pause_subscription`,
    `resume_subscription`, `cancel_subscription`, `create_invoice`, `adjust_invoice`, `cancel_invoice`,
    `register_payment`, `refund_payment`, `add_financial_entry`, `run_billing_for_company`).
  - `private.generate_due_invoices`: `FOR UPDATE SKIP LOCKED`, laço que recupera ciclos perdidos,
    antecedência (`invoice_lead_days`), data de término, `ON CONFLICT (subscription_id, period_start)
    DO NOTHING`; fim do teste grátis ativa a assinatura; só empresas ativas são cobradas.
  - Triggers: emissão → livro-razão `invoice_issued` + timeline; pagamento/estorno → recálculo
    (`amount_paid` = Σ pagamentos − Σ estornos; pending/partially_paid/paid/refunded), livro-razão,
    timeline, notificação e sincronização de inadimplência.
  - `private.sync_delinquency`: cliente Ativo/Teste ⇄ Inadimplente e assinatura active ⇄ past_due;
    "Inadimplente" só pode ser atribuído pelo sistema (trigger bloqueia atribuição manual).
  - `private.mark_overdue` (uma vez por fatura, notificação agregada por empresa),
    `private.notify_due_soon`, `private.run_daily_billing` + `private.job_runs`; pg_cron
    `webcash-daily-billing` às 06:05 UTC (03:05 BRT).
  - Estorno: `finance.approve` + autenticação recente; falha de step-up retorna `{ok:false}` e é auditada.
  - Views `invoices_overview` (status "Vencido" derivado, dias em atraso, saldo) e
    `subscriptions_overview` (valor mensal); RPCs `delinquency_report` (faixas) e `finance_summary`.
  - `apply_gateway_event` (somente `service_role`): localiza a fatura pela referência externa (id da
    fatura) ou pelo id da cobrança; idempotente por transação; trata pagamento, estorno e processamento.
- Edge Function `payment-webhook/<provedor>` (sem JWT; autenticidade pela assinatura do provedor) com
  adaptadores em `supabase/functions/_shared/gateways/`: Asaas (token no header), Stripe (HMAC com
  tolerância de 5 min), Mercado Pago (manifesto `x-signature` + consulta do pagamento na API) e Efí
  (parâmetro `hmac` da URL). Sem secrets → 503 "Não configurado". `webhook_events` com
  `UNIQUE(provider, event_id)`; reentregas só reprocessam eventos que falharam.
- Frontend: Assinaturas (lista, criação com prévia das próximas cobranças, edição, pausa/retomada,
  cancelamento com opção de cancelar faturas futuras), Financeiro (KPIs do período, faturas,
  pagamentos, livro-razão, nova cobrança, lançamento de receita/despesa, "Gerar cobranças agora",
  painel da fatura com pagamento parcial, encargos, ajuste, cancelamento e estorno com reautenticação),
  Inadimplência (KPIs, gráfico por faixa com alternância para tabela, lista filtrável). Detalhe do
  cliente ganhou assinaturas e faturas operáveis.
- Testes: pgTAP `08_finance` (104 asserções: idempotência, datas, âncora 31, antecedência, término,
  teste grátis, parciais, estornos com step-up, encargos, vencidos, inadimplência, cancelamentos,
  isolamento, gateway, rotina diária); Vitest dos adaptadores de gateway (16) e da prévia de cobrança;
  E2E `04-finance` (6 cenários).

## Fase 5 — entregue
- Migration `20261205001500_reports.sql`:
  - Escopo por permissão (`private.report_scope`): CEO vê tudo; demais, só as empresas onde têm
    **todas** as permissões do relatório. Pedido para empresa sem permissão → 42501.
  - Relatórios analíticos (formato único: resumo com comparação ao período anterior de mesmo tamanho,
    colunas tipadas, linhas e totais): faturamento por empresa e consolidado, crescimento mensal,
    receita recorrente (MRR/ARR/churn), recebidos e pendentes, inadimplência (posição atual),
    clientes (ativos/novos/cancelados), desempenho comercial (por responsável) e por funcionário.
  - Listas exportáveis: clientes (documento mascarado), assinaturas, faturas, inadimplência e auditoria.
  - `public.report_catalog()` e `public.report_data(...)`: valida período (≤ 10 anos), formato e
    permissão; exportação exige a permissão de exportar do módulo (`reports.export`,
    `customers.export`, ...), tem limite de 30 exportações / 10 min por usuário e 10.000 linhas, e é
    auditada (`report_exported`, com relatório, formato, filtros e nº de linhas).
- Edge Function `export-report`: gera **CSV** (`;`, BOM UTF-8, proteção contra injeção de fórmula),
  **Excel** (OOXML com formatos de moeda/data/percentual, abas Dados e Resumo, filtro e painel
  congelado) e **PDF** (pdf-lib; KPIs, tabela paginada com cabeçalho repetido e totais) a partir de
  `report_data` executada com o JWT do usuário (RLS e permissões valem). Edge Function
  `integration-status`: informa apenas se cada secret existe.
- Migration `20261205001600_admin_lgpd.sql`:
  - Notificações: novo cliente e alteração de configurações da empresa; tipos podem ser desligados
    globalmente pelo CEO (acesso não autorizado, exclusão de empresa, LGPD e sistema são obrigatórios).
  - `update_system_setting`: organização (dados e logotipo da WebCash), políticas de segurança,
    retenção e notificações. Segurança e retenção exigem MFA recente + senha especial e são auditadas
    como `critical_setting_changed`.
  - Integrações: gravação só por `save_integration` (config aceita apenas ambiente e observações);
    desativar um gateway numa empresa **retém** as confirmações (`ignored/integration_disabled`),
    que podem ser reprocessadas (`reprocess_webhook_event`) — nada é perdido.
  - LGPD: ciclo das solicitações protegido por trigger (encerradas são imutáveis, recusa exige motivo,
    exclusão só conclui com anonimização); `lgpd_export_customer` (JSON completo, auditado) e
    `lgpd_anonymize_customer` (nome conferido + autenticação recente; remove PII do cadastro, da
    timeline, das notas das faturas, das notificações e da auditoria; preserva faturas e pagamentos;
    conclui a solicitação vinculada).
  - Retenção: `private.run_retention` (auditoria, webhooks, notificações, rate limits, job_runs) no
    pg_cron `webcash-retention`; `system_jobs_status` para o CEO.
- Frontend: Relatórios (seletor por permissão, período, KPIs com variação, gráfico com alternância
  para tabela, tabela ordenável com totais, exportação), Auditoria (filtros, busca por usuário, detalhe
  antes/depois, exportação), Integrações (status por secret, URL do webhook, ambiente, ativar/desativar
  por empresa ou global, eventos recebidos com reprocessamento, canais E-mail/WhatsApp "Não
  configurado"), Configurações (Empresa, WebCash, Segurança, Retenção + rotinas, Notificações, LGPD) e
  botão Exportar em Clientes, Assinaturas, Faturas e Inadimplência — oculto sem a permissão.
- Testes: pgTAP `09_reports_admin_lgpd` (total 466 asserções na suíte), Vitest dos geradores de
  exportação (9), E2E `05-admin` (8 cenários: exportações e bloqueios no servidor, escopo das
  notificações em tempo real, auditoria, integrações, configurações com senha especial, LGPD, celular).

## Fase 6 — entregue
- Revisão de segurança do banco (automatizada em `supabase/tests/10_security.test.sql`):
  - **Corrigido:** `system_settings` ainda concedia INSERT/UPDATE ao `authenticated` (RLS limitava ao
    CEO), o que permitiria ao CEO alterar políticas de segurança/retenção pela API sem passar pela RPC
    (validação, senha especial, MFA e auditoria). Privilégios revogados
    (`20261206000100_security_hardening.sql`).
  - Invariantes testadas: sem escrita direta em financeiro/auditoria/webhooks/integrações/configurações;
    linha do tempo imutável; views com `security_invoker`; rotinas internas (`notify`, `audit_event`,
    jobs, step-up, `apply_gateway_event_core`, bootstrap) não executáveis por usuários; eventos de
    gateway só pelo `service_role`; nenhuma RPC `SECURITY DEFINER` aberta ao pseudo-papel `public`;
    bucket de logotipos restrito (2 MB, sem SVG); comportamento: o CEO não altera política por UPDATE
    direto nem apaga auditoria.
  - `supabase db lint` (plpgsql_check): sem erros; três funções marcadas IMMUTABLE usando expressões
    STABLE passaram a STABLE (nenhuma é usada em índice).
- Frontend:
  - Cabeçalhos de segurança com fonte única (`deploy/security-headers.mjs`) gerando `public/_headers`,
    `public/_redirects` e `vercel.json` (`npm run headers`) e aplicados no `vite preview`: CSP sem
    `unsafe-inline` em scripts e sem `eval`, `frame-ancestors 'none'`, HSTS, `X-Frame-Options`,
    `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP e cache imutável dos assets.
  - Script de tema movido para `public/theme-init.js` (sem script inline); zod em modo `jitless`
    (o JIT testa `new Function`, bloqueado pela CSP) carregado antes de qualquer schema.
  - Code splitting dos vendors (react, forms, data, radix, supabase, charts): nenhum chunk > 500 kB;
    gráficos só carregam nas páginas que os usam.
- Edge Functions: `export-report` não repassa mais mensagens de erros inesperados do banco
  (resposta genérica + log). `supabase/functions/.env.example` alinhado aos secrets realmente lidos.
- Segredos: varredura do repositório e do bundle de produção sem achados (as únicas chaves versionadas
  são as chaves de demonstração públicas do Supabase local, usadas só pelo E2E).
- README com instalação, variáveis, testes, deploy (Supabase + frontend com cabeçalhos) e checklist.
- Testes: Vitest dos cabeçalhos (sincronia dos arquivos gerados, diretivas obrigatórias, `index.html`
  sem script inline) e E2E `06-security-headers` (build de produção servido com os cabeçalhos; login
  com MFA e navegação sem nenhuma violação de CSP). Correção de robustez no E2E: o build do teste é
  gerado fora da pasta observada pelo servidor de desenvolvimento.
- **Validação final** (após `supabase db reset` do zero): typecheck ✅ · Vitest 78/78 ✅ · pgTAP 481/481 ✅
  · E2E 35/35 (specs 01–06) ✅ · `npm run build` sem avisos ✅.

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
- **Status "Inadimplente" é exclusivo do sistema**: atribuído/removido pela rotina de inadimplência
  (bloqueado no banco para atribuição manual). A marcação ocorre a partir de 1 dia de atraso.
- **Sem cobrança retroativa**: ao criar ou retomar uma assinatura, o 1º ciclo cobrado é o primeiro a
  partir de hoje (valores passados entram como fatura avulsa). Ciclos perdidos por falha do job são
  recuperados.
- **Encargos de atraso** (multa % + juros % ao mês pro rata dia) são calculados uma única vez, no primeiro
  recebimento após o vencimento, sobre o principal em aberto, e ficam congelados na fatura; podem ser
  dispensados no recebimento (registro no livro-razão).
- **Cancelar fatura só sem pagamentos**; com pagamentos, o caminho é o estorno (novo lançamento).
- **Cancelamento de assinatura** mantém faturas vencidas e do dia como dívida; opcionalmente cancela as
  de vencimento futuro sem pagamento.
- **Troca de frequência** só pela troca de plano (aplica-se do próximo ciclo; a âncora é mantida).
- **Webhooks**: a criação de cobranças no provedor não foi implementada (exige credenciais reais);
  quem emitir a cobrança deve enviar o id da fatura WebCash como referência externa (`externalReference`
  no Asaas, `metadata.invoice_id` na Stripe, `external_reference` no Mercado Pago, `txid` = id sem
  hífens na Efí). Por minimização (LGPD), `webhook_events.payload` guarda o evento normalizado, sem
  dados pessoais do pagador. Excedente pago via gateway é registrado como encargo.
- **Timeline imutável**: só notas e interações podem ser inseridas pela API, sempre em nome do próprio
  usuário; eventos de sistema vêm de triggers.
- **Relatórios financeiros exigem `reports.view` + `finance.view`** (o Comercial não vê faturamento);
  clientes/comercial exigem `customers.view`; por funcionário exige `employees.view`.
- **Exportação gerada no servidor** a partir da mesma RPC da tela (o que se exporta é exatamente o que
  o usuário pode ver); o botão some sem a permissão, e o servidor valida de novo.
- **Excel gerado manualmente (OOXML + fflate)** em vez de bibliotecas pesadas, para caber na Edge
  Function e manter números como números (moeda, datas e percentuais formatados).
- **Exclusão LGPD = anonimização** (dados financeiros têm guarda legal); o cadastro fica "Arquivado"
  com o nome "Titular anonimizado" e a dívida continua visível na inadimplência.
- **E-mail e WhatsApp não implementados**: aparecem como "Não configurado" e não podem ser ativados
  (constraint no banco). As notificações funcionam na central interna em tempo real.
- **CSP permite `style-src 'unsafe-inline'`**: Radix UI e Recharts posicionam elementos com atributos
  `style`; scripts continuam restritos a `'self'`.
- **CSP padrão libera `*.supabase.co`**; para restringir ao projeto, regenerar com
  `npm run headers -- --supabase-origin=https://<ref>.supabase.co`.
- Logotipos: bucket público somente leitura; escrita só CEO; SVG bloqueado (risco de script).

## Configurações externas pendentes (produção)
- [ ] Criar projeto Supabase e rodar `supabase link` + `supabase db push`.
- [ ] Auth (painel): desativar signups; senha mínima 10 + requisitos; habilitar MFA TOTP;
      Site URL e Redirect URLs do domínio de produção; colar os templates de
      `supabase/templates/*.html` (convite e recuperação usam `token_hash`).
- [ ] SMTP próprio no Auth (o SMTP padrão do Supabase tem limite baixo de envio).
- [ ] Executar `supabase/bootstrap/create_ceo.sql` (papel postgres) para o primeiro CEO.
- [ ] Variáveis do frontend: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
- [ ] Gateways (opcional, por provedor): `supabase secrets set ASAAS_WEBHOOK_TOKEN=...`,
      `STRIPE_WEBHOOK_SECRET=...`, `MERCADOPAGO_WEBHOOK_SECRET=...` + `MERCADOPAGO_ACCESS_TOKEN=...`,
      `EFI_WEBHOOK_TOKEN=...`; cadastrar no painel do provedor a URL
      `https://<projeto>.supabase.co/functions/v1/payment-webhook/<asaas|stripe|mercadopago|efi>`
      (Efí: acrescentar `?hmac=<EFI_WEBHOOK_TOKEN>&ignorar=`). Deploy: `supabase functions deploy payment-webhook --no-verify-jwt`.
- [ ] Confirmar que a extensão pg_cron está ativa no projeto (os jobs `webcash-daily-billing` e
      `webcash-retention` são criados pelas migrations; a tela Configurações → Retenção mostra a última execução).
- [ ] Deploy das demais Edge Functions: `supabase functions deploy invite-employee export-report integration-status`
      (com verificação de JWT, padrão).
- [ ] Publicar o frontend em host que aplique `public/_headers` (Netlify/Cloudflare Pages) ou `vercel.json`;
      em outro servidor, replicar os cabeçalhos. Checklist completo no README.

## Não implementado nesta versão (explícito)
- **Envio de notificações por e-mail e WhatsApp**: falta integrar um provedor. Secrets previstos:
  `EMAIL_PROVIDER_API_KEY` + `EMAIL_FROM` e `WHATSAPP_ACCESS_TOKEN` + `WHATSAPP_PHONE_NUMBER_ID`. A
  interface mostra os canais como "Não configurado" e o banco impede ativá-los.
- **Emissão de cobranças nos gateways** (criar boleto/Pix/cartão no provedor): apenas a recepção de
  confirmações por webhook está implementada; a emissão exige credenciais reais de cada provedor.
