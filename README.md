# WebCash OS

Plataforma administrativa corporativa multiempresa da WebCash (holding de Promoforia, WebGym, BookWeb
e futuras empresas): empresas, funcionários e permissões, CRM, assinaturas e cobranças recorrentes,
financeiro com livro-razão, inadimplência, relatórios com exportação, notificações em tempo real,
auditoria imutável e fluxos de LGPD.

- **Frontend:** React 19 + TypeScript (Vite), Tailwind CSS, componentes shadcn/Radix, TanStack Query,
  react-hook-form + zod, Recharts, date-fns. Tudo em PT-BR, R$ e DD/MM/AAAA (America/Sao_Paulo).
- **Backend:** Supabase: Postgres com RLS em todas as tabelas, RPCs `SECURITY DEFINER` para operações
  com regra de negócio, Edge Functions (Deno), Realtime, Storage e pg_cron.

Documentação técnica:
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md): modelo de dados, RBAC, RLS, fluxos de cobrança, webhooks, auditoria, LGPD e jobs.
- [`PROGRESS.md`](PROGRESS.md): o que foi entregue por fase, decisões tomadas e o que **não** foi implementado.

---

## 1. Requisitos

| Ferramenta | Versão |
|---|---|
| Node.js | 22 ou superior |
| Docker | necessário para o Supabase local |
| Supabase CLI | instalada pelo projeto (`npx supabase`, v3.5+) |
| psql | usado pelos testes E2E para preparar dados |
| Playwright + Chromium | somente para os testes E2E |

## 2. Instalação e execução local

1. Instale as dependências:

   ```bash
   npm install
   ```

2. Suba o Supabase local (Postgres, Auth, Storage, Realtime, Inbucket):

   ```bash
   npx supabase start
   ```

3. Aplique as migrations do zero:

   ```bash
   npx supabase db reset
   ```

4. Copie as variáveis do frontend e preencha `VITE_SUPABASE_ANON_KEY` com a `anon key` que o
   `supabase start` exibe:

   ```bash
   cp .env.example .env.local
   ```

5. (Opcional) Rode as Edge Functions locais. Sem secrets, os gateways aparecem como "Não configurado":

   ```bash
   cp supabase/functions/.env.example supabase/functions/.env.local
   ```

   ```bash
   npx supabase functions serve --env-file supabase/functions/.env.local
   ```

6. Inicie o frontend em <http://localhost:5173>:

   ```bash
   npm run dev
   ```

7. Crie o primeiro CEO. O cadastro público é desativado: a entrada é só por convite ou por este
   bootstrap. Crie o usuário no Studio local (<http://127.0.0.1:54323>, Authentication → Add user,
   marcando "Auto Confirm") e execute `supabase/bootstrap/create_ceo.sql` no SQL Editor, trocando o
   e-mail e a senha especial. No primeiro login, o app exige a configuração do MFA (TOTP).

E-mails locais (convites, recuperação de senha) chegam ao Inbucket: <http://127.0.0.1:54324>.

## 3. Variáveis de ambiente

### Frontend (`.env.local`, valores públicos)

| Variável | Descrição |
|---|---|
| `VITE_SUPABASE_URL` | URL do projeto Supabase |
| `VITE_SUPABASE_ANON_KEY` | Chave `anon`/publishable. É pública por definição: a segurança vem do RLS |

> A chave `service_role` **nunca** vai para o frontend nem para o repositório.

### Edge Functions (secrets do Supabase)

`SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` são injetadas automaticamente.

| Secret | Uso |
|---|---|
| `APP_URL`, `APP_ALLOWED_ORIGINS` | Origens autorizadas (CORS) e links de convite |
| `APP_ENV` | `production` desativa as origens `localhost` |
| `ASAAS_WEBHOOK_TOKEN` | Webhook do Asaas (token do header `asaas-access-token`) |
| `STRIPE_WEBHOOK_SECRET` | Webhook da Stripe (assinatura `Stripe-Signature`) |
| `MERCADOPAGO_WEBHOOK_SECRET`, `MERCADOPAGO_ACCESS_TOKEN` | Webhook do Mercado Pago (assinatura + consulta do pagamento) |
| `EFI_WEBHOOK_TOKEN` | Webhook da Efí (parâmetro `hmac` da URL) |
| `EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | Reservados: o envio por e-mail/WhatsApp **não** está implementado nesta versão |

Modelo completo: [`supabase/functions/.env.example`](supabase/functions/.env.example).

## 4. Testes

| Comando | O que cobre |
|---|---|
| `npm run typecheck` | TypeScript do app, do Vite e dos cabeçalhos |
| `npm test` | Vitest: validadores (CPF/CNPJ/telefone), cobrança, adaptadores de gateway, geradores CSV/Excel/PDF, cabeçalhos de segurança |
| `npm run test:db` | pgTAP: cobertura de RLS, isolamento entre empresas, imutabilidade, MFA do CEO, ciclo de vida de empresas, permissões, cobrança, CRM, financeiro, relatórios/LGPD e invariantes de segurança |
| `npm run test:e2e` | Playwright contra o Supabase local: login/MFA, empresas, funcionários, CRM, financeiro, relatórios e exportações, notificações, auditoria, integrações, configurações, LGPD, celular sem overflow e o build de produção sob a CSP |
| `npm run test:all` | Tudo acima, em sequência |

Os E2E precisam do `supabase start` e das Edge Functions locais em execução. Para incluir o teste do
webhook do Asaas, suba as funções com `ASAAS_WEBHOOK_TOKEN=e2e-asaas-token` e exporte a mesma
variável como `E2E_ASAAS_WEBHOOK_TOKEN`.

## 5. Deploy em produção

### 5.1 Supabase

1. Crie o projeto e vincule-o:

   ```bash
   npx supabase link --project-ref <ref-do-projeto>
   ```

2. Aplique as migrations. Elas criam schema, RLS, RPCs, bucket de logotipos, Realtime e jobs do pg_cron:

   ```bash
   npx supabase db push
   ```

3. Publique as Edge Functions. O webhook de pagamentos é chamado pelos gateways, sem JWT; a
   autenticidade vem da assinatura de cada provedor:

   ```bash
   npx supabase functions deploy invite-employee export-report integration-status
   ```

   ```bash
   npx supabase functions deploy payment-webhook --no-verify-jwt
   ```

4. Configure os secrets a partir de um arquivo local que **não** é versionado:

   ```bash
   npx supabase secrets set --env-file supabase/functions/.env
   ```

5. No painel, em **Authentication**:
   - desative o cadastro público (signups);
   - senha mínima de 10 caracteres, com maiúsculas, minúsculas, números e símbolos;
   - habilite MFA TOTP;
   - Site URL e Redirect URLs com o domínio de produção (`https://seu-dominio/**`);
   - cole os templates de `supabase/templates/*.html`: convite e recuperação usam `token_hash`,
     confirmado só após o clique em "Continuar" (proteção contra scanners de link);
   - configure um SMTP próprio (o SMTP padrão do Supabase tem limite baixo de envios).
6. Confirme que a extensão **pg_cron** está ativa. Os jobs `webcash-daily-billing` (03:05) e
   `webcash-retention` (04:10, horário de Brasília) são criados pelas migrations; a tela
   Configurações → Retenção mostra a última execução.
7. Crie o primeiro CEO com `supabase/bootstrap/create_ceo.sql` (SQL Editor, papel postgres).
8. Gateways (opcional): cadastre no painel de cada provedor a URL
   `https://<ref>.supabase.co/functions/v1/payment-webhook/<asaas|stripe|mercadopago|efi>`. A tela
   Integrações mostra a URL exata e os secrets que faltam. Quem emitir a cobrança no provedor deve
   enviar o id da fatura WebCash como referência externa (detalhes em `docs/ARCHITECTURE.md` §8).

### 5.2 Frontend

1. Gere o build com `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` de produção:

   ```bash
   npm run build
   ```

2. Publique a pasta `dist/` em um host estático com fallback de SPA para `index.html`. Os cabeçalhos
   de segurança já vêm prontos:
   - **Netlify / Cloudflare Pages:** `public/_headers` e `public/_redirects` são copiados para `dist/`;
   - **Vercel:** `vercel.json` (rewrites e cabeçalhos);
   - **Outro servidor (nginx etc.):** replique os cabeçalhos de `public/_headers`.

A CSP permite conexões com `https://*.supabase.co`. Para restringir ao seu projeto, ou para usar um
domínio próprio do Supabase, regenere os arquivos e faça commit:

```bash
npm run headers -- --supabase-origin=https://<ref>.supabase.co
```

A política fica em `deploy/security-headers.mjs`, fonte única usada pelos arquivos de deploy, pelo
`vite preview` e pelos testes.

## 6. Checklist de produção

- [ ] Migrations aplicadas (`supabase db push`) e `npm run test:db` verde no ambiente local.
- [ ] Signups desativados, política de senha, MFA TOTP, redirect URLs e templates de e-mail configurados.
- [ ] SMTP próprio configurado e convite de teste recebido.
- [ ] Primeiro CEO criado, MFA ativado no primeiro login e senha especial de confirmação definida.
- [ ] Edge Functions publicadas (`payment-webhook` com `--no-verify-jwt`; as demais com JWT).
- [ ] Secrets `APP_URL`, `APP_ALLOWED_ORIGINS` e `APP_ENV=production` definidos.
- [ ] Secrets dos gateways usados configurados e URLs de webhook cadastradas nos provedores.
- [ ] pg_cron ativo; Configurações → Retenção mostra execuções após o primeiro dia.
- [ ] Frontend publicado com os cabeçalhos de segurança; conferir em <https://securityheaders.com>.
- [ ] CSP restrita ao projeto (`npm run headers -- --supabase-origin=...`), se desejado.
- [ ] Nenhum `.env` versionado; a `service_role` só existe nos secrets do Supabase.
- [ ] Backups automáticos (e PITR, se disponível no plano) habilitados no projeto Supabase.
- [ ] Revisar `PROGRESS.md` → "Não implementado nesta versão" (envio por e-mail/WhatsApp e emissão de
      cobranças nos gateways).

## 7. Segurança: resumo

- RLS em **todas** as tabelas, com policy explícita por operação; o papel `anon` não tem acesso a
  nenhuma tabela ou RPC. Invariantes verificadas em `supabase/tests/00_rls_coverage` e `10_security`.
- Financeiro, auditoria, webhooks, integrações e configurações globais não aceitam escrita direta:
  só RPCs que validam permissão, regra de negócio e registram auditoria.
- Operações críticas (exclusão de empresas, estornos, políticas de segurança e retenção, anonimização
  LGPD) exigem reautenticação recente; as do CEO exigem também MFA e a senha especial de confirmação,
  com limite de tentativas e bloqueio temporário.
- `audit_logs` é append-only, com dados sensíveis mascarados; exportações também são auditadas.
- Segredos de gateways ficam só nos secrets das Edge Functions; webhooks validam a assinatura de cada
  provedor e são idempotentes.
- Frontend com CSP sem scripts inline nem `eval`, HSTS, `X-Frame-Options: DENY`, `nosniff`,
  `Referrer-Policy` e `Permissions-Policy`. O E2E `06-security-headers` navega pelo build de produção
  e falha se houver qualquer violação de CSP.

## Licença

Veja [LICENSE](LICENSE).
