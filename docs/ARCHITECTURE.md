# WebCash OS — Arquitetura

Documento de referência técnica do WebCash OS: o sistema central de gestão do ecossistema WebCash
(Promoforia, WebGym, BookWeb, WebCash e futuras empresas).

> Fonte da verdade para segurança é **o banco de dados** (RLS + funções SQL). O frontend apenas
> esconde o que o usuário não pode usar; nenhuma regra depende dele.

---

## 1. Visão geral

```
┌───────────────────────────┐       anon key + JWT do usuário        ┌──────────────────────────────┐
│  Frontend (React + Vite)  │ ─────────────────────────────────────▶ │ Supabase                     │
│  src/modules/<feature>    │   PostgREST (tabelas/RPC com RLS)      │  ├─ PostgreSQL (RLS, RPC)    │
│  TanStack Query, zod      │   Auth (senha, TOTP/MFA, convites)     │  ├─ Auth (GoTrue)            │
│  shadcn/ui + Tailwind     │   Storage (logotipos)                  │  ├─ Storage                  │
│                           │   Realtime (notificações)              │  ├─ Realtime                 │
│                           │   Edge Functions (convite, export,     │  ├─ Edge Functions (Deno)    │
└───────────────────────────┘   webhooks)                            │  └─ pg_cron (jobs diários)   │
                                                                     └──────────────────────────────┘
Gateways (Asaas, Stripe, Mercado Pago, Efí) ──webhook──▶ Edge Function `payment-webhook` (service_role, só no servidor)
```

- **Schema `public`**: tabelas de negócio, views (`security_invoker = true`) e RPCs expostas ao
  PostgREST. RLS habilitado em **todas** as tabelas.
- **Schema `private`**: funções auxiliares (`is_ceo`, `has_permission`, ...) e tabelas internas
  (segredo de confirmação do CEO, rate limit). Não é exposto pela API. Os papéis da aplicação têm
  apenas `USAGE` no schema e `EXECUTE` nas funções usadas por policies.
- **Edge Functions**: operações que precisam da `service_role` (convidar usuário no Auth, receber
  webhooks) ou de bibliotecas pesadas (exportar PDF/XLSX). Sempre validam o JWT do chamador e as
  permissões no banco antes de qualquer ação.

### Convenções
| Item | Regra |
|---|---|
| Dinheiro | `numeric(14,2)`, nunca `float` |
| Instantes | `timestamptz` |
| Vencimentos / datas de cobrança | `date` |
| "Hoje" | `private.today_sp()` = data atual em `America/Sao_Paulo` |
| Exclusão | soft delete (`deleted_at`) + arquivamento; exclusão definitiva é processo separado |
| Isolamento | `company_id` obrigatório, indexado, imutável (trigger) e com FKs compostas `(company_id, id)` |
| Domínios | `text` + `CHECK` (mais fácil de evoluir que enums) |

---

## 2. Modelo de dados (ER)

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "1:1"
    PROFILES ||--o| PLATFORM_ADMINS : "é CEO"
    PROFILES ||--o{ COMPANY_MEMBERSHIPS : "vínculos"
    COMPANIES ||--o{ COMPANY_MEMBERSHIPS : ""
    COMPANIES ||--|| COMPANY_SETTINGS : ""
    COMPANIES ||--o{ DEPARTMENTS : ""
    COMPANIES ||--o{ ROLES : "roles próprias"
    ROLES ||--o{ ROLE_PERMISSIONS : ""
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : ""
    ROLES ||--o{ COMPANY_MEMBERSHIPS : ""
    DEPARTMENTS ||--o{ COMPANY_MEMBERSHIPS : ""

    COMPANIES ||--o{ CUSTOMERS : ""
    CUSTOMERS ||--o{ CUSTOMER_EVENTS : "linha do tempo"
    COMPANIES ||--o{ PRODUCTS : ""
    PRODUCTS ||--o{ PLANS : ""

    CUSTOMERS ||--o{ SUBSCRIPTIONS : ""
    PLANS ||--o{ SUBSCRIPTIONS : ""
    SUBSCRIPTIONS ||--o{ INVOICES : "gera"
    CUSTOMERS ||--o{ INVOICES : ""
    INVOICES ||--o{ PAYMENTS : "recebe"
    PAYMENTS ||--o{ PAYMENTS : "estorno referencia"
    INVOICES ||--o{ FINANCIAL_TRANSACTIONS : ""
    PAYMENTS ||--o{ FINANCIAL_TRANSACTIONS : ""
    COMPANIES ||--o{ PAYMENT_METHODS : ""

    COMPANIES ||--o{ NOTIFICATIONS : ""
    PROFILES ||--o{ NOTIFICATIONS : "destinatário"
    COMPANIES ||--o{ AUDIT_LOGS : ""
    COMPANIES ||--o{ INTEGRATIONS : ""
    WEBHOOK_EVENTS }o--o| COMPANIES : ""
    CUSTOMERS ||--o{ DATA_SUBJECT_REQUESTS : "LGPD"
```

### Tabelas

| Grupo | Tabela | Observações |
|---|---|---|
| Identidade | `profiles` | 1:1 com `auth.users`, criado por trigger. Preferência de tema por usuário. |
| | `platform_admins` | Quem é CEO. Sem nenhuma policy de escrita: só via script SQL de bootstrap. |
| | `company_memberships` | Usuário × empresa × role + dados de RH (cargo, departamento, contratação, status, último acesso, convite). **É o "funcionário"**. |
| | `roles`, `permissions`, `role_permissions` | RBAC. `roles.company_id NULL` = modelo global do sistema. |
| | `departments` | Por empresa. |
| Empresas | `companies`, `company_settings`, `system_settings` | `company_settings` criado automaticamente. |
| Comercial | `customers`, `customer_events`, `products`, `plans` | Cliente não tem login. Unicidade de e-mail/documento por empresa. |
| Financeiro | `subscriptions`, `invoices`, `payments`, `financial_transactions`, `payment_methods` | Hierarquia assinatura → fatura → pagamento → livro-razão. |
| Operação | `notifications`, `audit_logs`, `integrations`, `webhook_events`, `data_subject_requests` | |
| Interno (`private`) | `ceo_confirmation_secrets`, `rate_limits` | Nunca expostos. |

### Integridade entre empresas por FK composta
Toda tabela filha referencia o pai por `(company_id, <pai>_id)` → `pai(company_id, id)`. Assim é
**impossível** (no nível do banco) criar uma assinatura da empresa A para um cliente da empresa B,
mesmo com um bug em RPC. Ex.: `subscriptions(company_id, customer_id) → customers(company_id, id)`.

---

## 3. Autenticação e MFA

```mermaid
sequenceDiagram
    participant U as Usuário
    participant FE as Frontend
    participant A as Supabase Auth
    participant DB as Postgres
    U->>FE: e-mail + senha
    FE->>A: signInWithPassword
    A-->>FE: sessão (aal1)
    FE->>DB: rpc get_my_context()
    DB-->>FE: is_platform_admin, memberships, permissões
    alt é CEO e não tem fator TOTP
        FE->>U: única tela disponível: configurar MFA
        U->>FE: escaneia QR + código
        FE->>A: mfa.enroll + challengeAndVerify
    else é CEO com fator
        FE->>U: tela de código TOTP
        FE->>A: mfa.challengeAndVerify
    end
    A-->>FE: sessão aal2 (JWT com aal=aal2, amr[totp])
    FE->>DB: chamadas normais — private.is_ceo() exige aal2
```

- **Cadastro público desativado** (`enable_signup = false`). Usuários entram apenas por convite
  (Edge Function `invite-employee`) ou pelo bootstrap do CEO.
- **Política de senha**: mínimo 10 caracteres, maiúsculas, minúsculas, dígitos e símbolos
  (configuração do Auth) + validação zod no frontend.
- **Recuperação de senha**: `resetPasswordForEmail` com resposta sempre genérica (não revela se o
  e-mail existe — evita enumeração). Rate limit do próprio Supabase Auth.
- **MFA do CEO no banco**: `private.is_ceo()` só retorna `true` se o usuário está em
  `platform_admins` **e** o JWT tem `aal = 'aal2'`. Um CEO sem MFA verificado não tem nenhum
  privilégio de CEO, mesmo chamando a API diretamente.
- **Funcionários** podem ativar MFA opcionalmente (Configurações → Segurança).
- **Último acesso**: `rpc touch_last_access()` chamado ao abrir o app (com intervalo mínimo).

### Bootstrap do primeiro CEO
Feito fora do app, documentado em `supabase/bootstrap/create_ceo.sql` + README:
1. Criar o usuário no painel do Supabase (Auth → Users → Add user) ou via convite.
2. No SQL Editor (papel `postgres`), executar `select private.bootstrap_ceo('email@dominio');`.
3. Definir a senha especial de confirmação: `select private.set_ceo_confirmation_password('email', '<senha>');`
   (ou pela tela Configurações → Segurança, que exige MFA recente + senha especial atual quando já existe).

`private.bootstrap_ceo` não é executável por `anon`/`authenticated`/`service_role`.

---

## 4. RBAC — papéis e matriz de permissões

Permissões são chaves `modulo.acao`. Ações: `view`, `create`, `edit`, `delete`, `export`, `approve`.

- **CEO**: não é uma role — é `platform_admins` + `aal2`. Tem todas as permissões em todas as empresas.
- **Roles globais (modelos do sistema)**: `company_admin`, `manager`, `finance`, `sales`, `support`,
  `attendance`, `operational`. Editáveis apenas pelo CEO.
- **Roles da empresa**: criadas pelo CEO ou por quem tem `roles.create` na empresa. Um não-CEO
  **só pode conceder permissões que ele mesmo possui** na empresa (anti-escalonamento) e nunca pode
  alterar o próprio vínculo.

### Catálogo e matriz (modelos globais)

Legenda: A = Administrador da empresa, G = Gerente, F = Financeiro, C = Comercial, S = Suporte,
At = Atendimento, O = Operacional. CEO tem tudo.

| Permissão | Descrição | A | G | F | C | S | At | O |
|---|---|---|---|---|---|---|---|---|
| dashboard.view | Ver dashboard da empresa | ✔ | ✔ | ✔ | ✔ |  |  |  |
| customers.view | Ver clientes | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| customers.create | Cadastrar clientes | ✔ | ✔ |  | ✔ |  | ✔ |  |
| customers.edit | Editar clientes / registrar interações | ✔ | ✔ |  | ✔ | ✔ | ✔ |  |
| customers.delete | Excluir (arquivar) clientes | ✔ |  |  |  |  |  |  |
| customers.export | Exportar clientes | ✔ | ✔ |  | ✔ |  |  |  |
| products.view | Ver produtos e planos | ✔ | ✔ | ✔ | ✔ | ✔ |  | ✔ |
| products.create / edit / delete | Gerir produtos e planos | ✔ | ✔ (c/e) |  |  |  |  |  |
| subscriptions.view | Ver assinaturas | ✔ | ✔ | ✔ | ✔ | ✔ |  |  |
| subscriptions.create / edit | Criar/alterar assinaturas | ✔ | ✔ | ✔ | ✔ (c) |  |  |  |
| subscriptions.delete | Cancelar assinaturas | ✔ | ✔ |  |  |  |  |  |
| subscriptions.export | Exportar assinaturas | ✔ | ✔ | ✔ |  |  |  |  |
| finance.view | Ver faturas, pagamentos, livro-razão | ✔ | ✔ | ✔ |  |  |  |  |
| finance.create | Emitir cobranças, registrar pagamentos, lançamentos | ✔ | ✔ | ✔ |  |  |  |  |
| finance.edit | Ajustar faturas não pagas | ✔ | ✔ | ✔ |  |  |  |  |
| finance.delete | Cancelar faturas sem pagamento | ✔ |  |  |  |  |  |  |
| finance.approve | Estornos (step-up) | ✔ |  |  |  |  |  |  |
| finance.export | Exportar financeiro | ✔ | ✔ | ✔ |  |  |  |  |
| delinquency.view / export | Inadimplência | ✔ | ✔ | ✔ |  |  |  |  |
| employees.view | Ver funcionários | ✔ | ✔ |  |  |  |  |  |
| employees.create | Convidar / vincular | ✔ |  |  |  |  |  |  |
| employees.edit | Alterar cargo, role, suspender | ✔ |  |  |  |  |  |  |
| employees.delete | Remover vínculo (step-up) | ✔ |  |  |  |  |  |  |
| roles.view / create / edit / delete | Roles da empresa | ✔ | ✔ (v) |  |  |  |  |  |
| reports.view / export | Relatórios | ✔ | ✔ | ✔ | ✔ (v) |  |  |  |
| notifications.view | Central de notificações | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| audit.view / export | Auditoria da empresa | ✔ |  |  |  |  |  |  |
| integrations.view / edit | Integrações da empresa | ✔ |  |  |  |  |  |  |
| settings.view / edit | Configurações da empresa | ✔ | ✔ (v) |  |  |  |  |  |
| lgpd.view / create / approve / export | Solicitações de titulares | ✔ |  |  |  |  |  |  |

Exclusivo do CEO (sem chave de permissão): empresas (criar, editar, arquivar, excluir), roles
globais, configurações globais, integrações globais, auditoria global e alteração de CEOs (somente
via SQL de servidor).

### Funções auxiliares (todas `SECURITY DEFINER`, `search_path = ''`)
| Função | Uso |
|---|---|
| `private.uid()` | `auth.uid()` |
| `private.is_platform_admin()` | está em `platform_admins` (sem checar MFA) — só para o frontend saber que deve exigir MFA |
| `private.is_ceo()` | `is_platform_admin()` **e** `aal2` |
| `private.is_member_of(company_id)` | CEO ou vínculo ativo em empresa ativa |
| `private.has_permission(company_id, 'modulo.acao')` | CEO ou vínculo ativo cuja role contém a permissão |
| `private.allowed_company_ids('modulo.acao')` | conjunto de empresas onde o usuário tem a permissão (usado nas policies) |
| `private.assert_permission(company_id, perm)` | lança `42501` se não tiver |
| `private.auth_age_seconds(method)` | idade do último evento de autenticação (claim `amr`) |
| `private.today_sp()` | data de hoje em America/Sao_Paulo |

As funções leem `company_memberships`/`role_permissions` como dono da função (bypass de RLS), o que
evita recursão de policies em `company_memberships`.

---

## 5. Estratégia de RLS

1. `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` em todas as tabelas (inclusive `private`). Um teste
   pgTAP (`supabase/tests/00_rls_coverage.test.sql`) falha se alguma tabela de `public` estiver sem RLS
   ou sem policy.
2. Policies separadas por operação (`SELECT`, `INSERT`, `UPDATE`, `DELETE`), sempre com
   `WITH CHECK` em escrita. Operações não permitidas recebem policy explícita `USING (false)` para
   deixar a intenção documentada.
3. Padrão de policy (avaliado uma única vez por consulta como *initPlan*):
   ```sql
   using (
     (select private.is_ceo())
     or company_id in (select private.allowed_company_ids('customers.view'))
   )
   ```
4. `company_id` nunca vem "confiado" do frontend: se o cliente enviar um `company_id` sem
   permissão, o `WITH CHECK` rejeita; e `company_id` não pode mudar depois (trigger
   `private.prevent_company_id_change`).
5. Tabelas sensíveis (`company_memberships`, `roles`, `role_permissions`, `invoices`, `payments`,
   `financial_transactions`, `audit_logs`) não aceitam escrita direta de não-CEO: as mutações passam
   por RPCs `SECURITY DEFINER` que validam permissão, anti-escalonamento e regras de negócio.
6. `audit_logs` e `financial_transactions` são *append-only*: trigger bloqueia `UPDATE`/`DELETE` para
   **qualquer** papel (inclusive `service_role`). A única exceção é a função interna de retenção/LGPD,
   não executável pela aplicação.
7. Privilégios de tabela também são restritos (`REVOKE` de `anon`; `authenticated` só recebe o que
   precisa; atualizações por coluna onde aplicável).

---

## 6. Operações críticas (step-up)

Aplicável a: excluir empresa, excluir/purgar empresa, excluir cliente, remover funcionário, estorno,
alterar a senha especial, alterações críticas de configuração.

Para **exclusão de empresa** (`rpc delete_company`):
1. Somente CEO (`private.is_ceo()` → já exige `aal2`).
2. O frontend mostra o impacto (`rpc company_impact_summary`: clientes, assinaturas ativas, faturas em
   aberto, funcionários).
3. Nome da empresa digitado exatamente.
4. Senha especial de confirmação verificada no servidor (`private.verify_ceo_confirmation`):
   hash bcrypt (`pgcrypto`), máx. 5 tentativas → bloqueio de 15 minutos.
5. MFA recente: o claim `amr` deve ter `totp` há no máximo 10 minutos (o frontend pede novo código
   TOTP quando necessário).
6. Auditoria: gravada pelo trigger e por um registro explícito da operação.

Falhas de step-up **não lançam exceção**: a RPC retorna `{ ok: false, error }` para que o contador de
tentativas, o log e a notificação de "tentativa não autorizada" sejam persistidos (uma exceção
desfaria a transação).

A exclusão é **soft delete** (`deleted_at`, `status = 'archived'`, `purge_after = now() + N dias`,
configurável em `system_settings.retention.company_recovery_days`). Durante o período é possível
restaurar (`rpc restore_company`). Depois, `rpc purge_company` (mesmo step-up) anonimiza dados pessoais
de clientes, encerra vínculos e marca a empresa como `purged`, **preservando** faturas, pagamentos e
livro-razão (obrigação legal/fiscal).

Para não-CEOs (ex.: estorno por quem tem `finance.approve`), o step-up exige autenticação recente
(qualquer método no `amr` há ≤ 10 min; o frontend pede a senha novamente).

---

## 7. Fluxo de geração de cobranças

```mermaid
flowchart TD
    CRON[pg_cron 03:05 America/Sao_Paulo] --> RUN[private.run_daily_billing]
    RUN --> GEN[generate_due_invoices hoje_sp]
    GEN --> LOOP{assinatura ativa/trial com next_billing_date - antecedência <= hoje}
    LOOP -->|sim| LOCK[SELECT ... FOR UPDATE SKIP LOCKED]
    LOCK --> INS[INSERT invoice ON CONFLICT subscription_id, period_start DO NOTHING]
    INS --> ADV[next_billing_date = private.next_billing_date ...]
    ADV --> LOOP
    LOOP -->|não| OVD[mark_overdue: notifica faturas recém-vencidas]
    OVD --> DLQ[sync_delinquency: Ativo ⇄ Inadimplente]
    DLQ --> UPC[notifica assinaturas com cobrança em N dias]
```

- **Frequências**: `billing_interval` ∈ {`day`,`week`,`month`,`year`} + `interval_count`.
  Semanal = week/1 (âncora: dia da semana da data inicial), quinzenal = week/2, mensal = month/1,
  trimestral = month/3, semestral = month/6, anual = year/1, personalizada = day/N.
- **`private.next_billing_date(current, interval, count, anchor_day)`**: função única, `IMMUTABLE`,
  testada em pgTAP e espelhada em TypeScript (`src/lib/billing.ts`, testada em Vitest). Para mês/ano
  usa o dia âncora original: 31/01 → 28/02 (ou 29) → 31/03 → 30/04.
- **Idempotência**: `UNIQUE (subscription_id, period_start)` + avanço do ponteiro na mesma
  transação com lock de linha. Rodar duas vezes nunca duplica.
- **Status "Vencido"** é derivado: `status in ('pending','partially_paid') and due_date < today_sp()`,
  exposto como `effective_status` na view `invoices_overview`. Nunca é gravado manualmente.
- **Pagamento parcial**: trigger em `payments` recalcula `amount_paid` = Σ pagamentos − Σ estornos e o
  status (`pending` → `partially_paid` → `paid`; estorno total → `refunded`).
- **Sem cobrança retroativa**: na criação/retomada, o 1º ciclo é o primeiro a partir de hoje; ciclos
  perdidos por falha do job são recuperados pelo laço de geração. Antecedência: `invoice_lead_days`.
- **Encargos**: multa (`late_fee_percent`) + juros pro rata (`monthly_interest_percent` ÷ 30 × dias),
  calculados uma vez no primeiro recebimento após o vencimento, sobre o principal em aberto, e
  congelados na fatura (lançamento `invoice_adjusted`).
- **Escrita somente por RPC**: `INSERT/UPDATE` diretos em `subscriptions` e `invoices` são revogados.
- **Imutabilidade**: `payments` e `financial_transactions` não aceitam UPDATE/DELETE. Estorno é um
  novo `payment` com `kind = 'refund'` e um novo lançamento `payment_refunded`, com motivo e autor.

### MRR
`MRR = Σ valor mensal normalizado das assinaturas ativas (active, past_due)`:

| intervalo | fator mensal |
|---|---|
| day / N | `amount × (365/12) / N` |
| week / N | `amount × (52/12) / N` |
| month / N | `amount / N` |
| year / N | `amount / (12 × N)` |

Assinaturas em teste (`trialing`), pausadas ou canceladas não entram. `ARR = MRR × 12`.
Implementado em `private.monthly_amount()` (SQL) e `src/lib/billing.ts` (TS), ambos testados.

### Inadimplência
Faixas pelos dias em atraso da fatura vencida mais antiga do cliente: `1–2`, `3–6`, `7–14`,
`15–30` e `>30` (marcos 1, 3, 7, 15 e 30+ dias pedidos no escopo). Taxa de inadimplência do período =
saldo ainda em aberto das faturas que venceram no período (até ontem) ÷ valor total dessas faturas.

---

## 8. Fluxo de webhooks

```mermaid
sequenceDiagram
    participant G as Gateway
    participant EF as Edge Function payment-webhook/:provider
    participant DB as Postgres (service_role)
    G->>EF: POST evento
    EF->>EF: rate limit por IP + adapter.verifySignature (segredo em env)
    alt assinatura inválida / provedor não configurado
        EF-->>G: 401 / 503 (evento gravado com signature_valid=false quando possível)
    else válida
        EF->>DB: insert webhook_events (provider, event_id) ON CONFLICT DO NOTHING
        alt já existia
            EF-->>G: 200 (duplicado, idempotente)
        else novo
            EF->>EF: adapter.normalize → {type: payment_confirmed|refunded|canceled, charge_id, amount}
            EF->>DB: rpc apply_gateway_event (somente service_role)
            DB->>DB: localiza fatura por gateway_charge_id, grava payment/refund, livro-razão
            EF->>DB: webhook_events.status = processed | failed
            EF-->>G: 200
        end
    end
```

- Adaptadores em `supabase/functions/_shared/gateways/<provedor>.ts` implementando a interface
  `PaymentGatewayAdapter` (`isConfigured`, `verifySignature`, `parseEvents`), sem lógica acoplada:
  Asaas (header `asaas-access-token`), Stripe (`Stripe-Signature`, HMAC-SHA256, tolerância de 5 min),
  Mercado Pago (`x-signature` sobre o manifesto `id;request-id;ts` + consulta do pagamento na API com o
  access token) e Efí (parâmetro `hmac` na URL do webhook). A emissão de cobranças no provedor **não**
  faz parte desta versão (exige credenciais reais); quem emitir deve enviar o id da fatura WebCash como
  referência externa, usada por `apply_gateway_event` para localizar a fatura.
- `webhook_events.payload` guarda o evento normalizado (sem dados pessoais do pagador).
- Segredos (`ASAAS_WEBHOOK_TOKEN`, `STRIPE_WEBHOOK_SECRET`, ...) vivem em **secrets das Edge Functions**
  (`supabase secrets set`), nunca no banco nem no frontend. Sem segredo configurado, o provedor aparece
  como **"Não configurado"** e o webhook responde 503.
- `UNIQUE (provider, event_id)` garante idempotência; `UNIQUE (gateway_provider, gateway_transaction_id)`
  em `payments` impede pagamento duplicado mesmo com eventos diferentes para a mesma transação.

---

## 9. Auditoria

- Trigger genérico `private.audit_row_change()` em todas as tabelas de negócio grava: ator
  (`auth.uid()` + e-mail), papel, empresa, tabela, id, ação, `old_data`, `new_data`, IP
  (`x-forwarded-for` do PostgREST quando disponível) e user agent.
- Campos sensíveis são removidos/mascarados (`password_hash`, tokens; documento mascarado).
- `audit_logs` é append-only (trigger bloqueia UPDATE/DELETE para todos). Leitura: CEO (tudo) e
  quem tem `audit.view` na empresa (somente registros daquela empresa).
- Retenção configurável (`system_settings.retention.audit_days`, padrão 1825 dias, mínimo 365) aplicada
  pelo job `webcash-retention` (único caminho que apaga auditoria, via GUC de manutenção; a limpeza é
  ela própria auditada como `retention_purge`).
- Tela Auditoria: filtros por período (dia em America/Sao_Paulo), registro, ação e e-mail do usuário;
  detalhe com antes/depois. Exportação pela lista `list_audit` (`audit.export`). Na anonimização LGPD, os dados pessoais do titular também são redigidos nos registros de
  auditoria daquele registro.

---

## 10. LGPD

- `data_subject_requests`: tipos `access`, `export`, `rectification`, `deletion`; status
  `open → in_progress → completed | rejected`; prazo (`due_at`, padrão 15 dias).
- `rpc lgpd_export_customer` (permissão `lgpd.export`): JSON com todos os dados do titular.
- `rpc lgpd_anonymize_customer` (`lgpd.approve` + autenticação recente): substitui nome, e-mail,
  telefone, documento e observações; mantém faturas/pagamentos (obrigação legal) vinculados ao
  registro anonimizado.
- Minimização: cliente não tem login; documento armazenado só com dígitos e mascarado em logs e
  exportações (`***.982.247-**`).
- A anonimização dispara `customers_zz_lgpd_redact`, que redige os dados pessoais em `audit_logs`,
  `notifications`, `customer_events` e nas observações das faturas daquele titular.
- Ciclo protegido por trigger (`dsr_guard`); nova solicitação gera notificação obrigatória
  (`lgpd_request`) para quem tem `lgpd.view` na empresa. Tela: Configurações → LGPD.

---

## 10.1 Relatórios e exportação

```mermaid
sequenceDiagram
    participant UI as Navegador
    participant EF as Edge Function export-report
    participant DB as Postgres (JWT do usuário)
    UI->>EF: POST {report, format, from, to, company_id, filters} + Bearer
    EF->>DB: rpc report_data(..., p_export=true)
    DB->>DB: permissões (view + export), escopo de empresas, rate limit, auditoria
    DB-->>EF: {summary, columns, rows, totals}
    EF->>EF: CSV | XLSX | PDF
    EF-->>UI: arquivo (Content-Disposition)
```

- A tela usa a mesma RPC (`p_export=false`, até 2.000 linhas), então a exportação contém exatamente o
  que o usuário vê. Erros mapeados: 401 (sessão), 403 (permissão/escopo), 429 (limite), 400 (entrada inválida).
- Período anterior para comparação: mesmo número de dias imediatamente antes.

## 10.2 Configurações e integrações

- `system_settings` só muda por `update_system_setting` (CEO). Chaves: `organization`, `security`,
  `retention` (estas duas com step-up completo), `notifications` (`disabled_types`).
- `integrations`: uma linha por provedor global (`company_id` nulo) ou por empresa; `enabled = false`
  retém confirmações do gateway (reprocessáveis). Canais de e-mail/WhatsApp não podem ser ativados.

---

## 11. Frontend

```
src/
  app/            roteamento, providers, guards (auth, MFA, permissão)
  components/     ui/ (shadcn), layout/, data-table/, shared/
  lib/            supabase client, formatação BR, billing.ts, validators (CPF/CNPJ/telefone), datas SP
  modules/
    auth/ dashboard/ companies/ customers/ subscriptions/ finance/ delinquency/
    employees/ reports/ notifications/ audit/ integrations/ settings/
  types/database.ts  (gerado: supabase gen types)
```

- **Contexto de acesso** (`get_my_context`) carregado após login: perfis, CEO?, vínculos e
  permissões por empresa. O menu é montado a partir das permissões.
- **Escopo de empresa**: seletor no topo (CEO vê "Todas as empresas"). Apenas filtro de
  conveniência — o banco continua decidindo o que pode ser lido.
- Tema claro/escuro persistido em `profiles.theme` (com cache local para evitar *flash*, aplicado por
  `public/theme-init.js` antes da renderização).
- **Cabeçalhos de segurança**: fonte única em `deploy/security-headers.mjs` (CSP com `script-src
  'self'`, sem `eval`; `connect-src` limitado à API e ao Realtime do Supabase; `frame-ancestors
  'none'`; HSTS; `X-Frame-Options: DENY`; `nosniff`; `Referrer-Policy`; `Permissions-Policy`).
  Gera `public/_headers`/`vercel.json` (`npm run headers`) e é aplicada pelo `vite preview`. O zod roda
  em modo `jitless` para não depender de `new Function`.
- **Code splitting**: páginas com `React.lazy`; vendors separados (react, forms, data, radix,
  supabase, charts).

---

## 12. Jobs (pg_cron)

| Job | Horário (America/Sao_Paulo) | Função |
|---|---|---|
| `webcash-daily-billing` | 03:05 diariamente | `private.run_daily_billing()` — gera faturas, vencidos, inadimplência, lembretes |
| `webcash-retention` | 04:10 diariamente | `private.run_retention()` — apaga auditoria, webhooks e notificações além do prazo, rate limits e execuções antigas |

pg_cron usa UTC; os horários são convertidos (03:05 BRT = 06:05 UTC; o Brasil não tem horário de verão
desde 2019). Todas as funções calculam "hoje" com `private.today_sp()`, então o horário exato do job
não altera o resultado.
