# Sistemas conectados (protocolo SaaS v1)

O WebCash OS é o painel central dos SaaS da WebCash. Cada SaaS (BookWeb, e-commerce, os próximos)
**continua dono do próprio banco e da própria cobrança**. O WebCash OS:

- **espelha** as contas de cliente de cada SaaS (dados, plano, situação, vencimentos, faturas), e
- **manda comandos** assinados que o SaaS executa com as regras dele (criar conta, trocar plano,
  suspender, dar baixa…).

Não há conexão direta entre bancos: o WebCash OS nunca recebe a chave do banco do SaaS, e o SaaS
nunca recebe acesso ao banco do WebCash. Tudo passa por HTTPS com assinatura HMAC.

## Conectar um sistema

1. WebCash OS → **Integrações → Sistemas conectados → Conectar sistema**: nome e endereço do SaaS
   (ex.: `https://bookweb.com.br`). Exige reautenticação.
2. A tela mostra **uma única vez** o segredo (`wcs_…`) e o endereço de avisos
   (`https://<projeto>.supabase.co/functions/v1/system-webhook/<id>`).
3. No servidor do SaaS, configure `WEBCASH_SECRET` (segredo) e `WEBCASH_WEBHOOK_URL` (endereço).
4. Clique em **Testar** (comando `ping`: carrega os planos do SaaS) e depois **Sincronizar tudo**.

O segredo fica no Vault (nunca aparece de novo; pode ser trocado em "Trocar segredo").

## Assinatura

Todos os corpos, nos dois sentidos, levam:

```
X-WebCash-Signature: t=<unix segundos>,v1=<hex HMAC-SHA256(segredo, t + "." + corpo)>
```

Quem recebe recusa (401) assinatura inválida ou com `t` a mais de 300 s do relógio.

## Comandos (WebCash OS → SaaS)

`POST <endereço do SaaS>/api/webcash/v1`, headers `X-WebCash-System` e `X-WebCash-Command`
(= `command_id`, chave de idempotência).

```json
{ "version": 1, "command_id": "uuid", "action": "change_plan",
  "external_id": "id da conta no SaaS", "payload": { "plan_code": "pro" }, "sent_at": "ISO" }
```

Resposta: `{ "ok": true, "account": <snapshot>, "password"?: "...", "plans"?: [...], "queued"?: n, "message"?: "..." }`
ou `{ "ok": false, "error": "codigo", "message": "texto para a equipe" }` (4xx).
O mesmo `command_id` nunca pode executar duas vezes: reenvio devolve a resposta anterior.
Senha provisória só vai na resposta; o WebCash OS mostra uma vez e não grava.

| Ação | Payload |
|---|---|
| `ping` | — (resposta: `system`, `version`, `plans[{code,name,price_cents}]`, `actions[]`) |
| `create_account` | `email`, `name`, `phone?`, `business_name?`, `document?`, `plan_code?`, `trial_days?`, `courtesy?`, `notes?` |
| `update_account` | qualquer de `email`, `name`, `phone`, `business_name`, `document`, `notes` |
| `reset_password` | — (resposta com `password`) |
| `delete_account` | — (o WebCash OS exige reautenticação e o e-mail digitado) |
| `change_plan` | `plan_code` |
| `set_status` | `status`: `active` · `suspended` · `canceled`, `reason?` |
| `set_courtesy` | `courtesy`: boolean |
| `set_free_months` | `months` (0–36) |
| `set_dates` | `trial_ends_on?`, `next_due_date?` (`YYYY-MM-DD`) |
| `confirm_payment` | `invoice_external_id`, `method` (`pix`·`boleto`·`credit_card`·`manual`), `note?` |
| `waive_invoice` / `cancel_invoice` | `invoice_external_id`, `reason` |
| `generate_invoice` | — |
| `sync_account` | — |
| `sync_all` | — (o SaaS põe todas as contas na fila de avisos; resposta `queued`) |

## Avisos (SaaS → WebCash OS)

`POST <WEBCASH_WEBHOOK_URL>` com até 200 eventos; `id` único por evento (repetido é ignorado).
Qualquer evento com erro devolve 500 e o SaaS reenvia o lote depois.

```json
{ "events": [
  { "id": "bw:<conta>:<ms>", "type": "account.updated", "data": { "account": <snapshot> } },
  { "id": "...", "type": "account.deleted", "data": { "external_id": "..." } }
] }
```

Tipos: `account.created`, `account.updated`, `account.synced`, `account.deleted`, `ping`.

## Snapshot v1 (foto da conta)

Só **acrescente** campos; nunca mude o significado de um campo existente.

```
external_id, email, name, business_name, phone, document,
status: trial | active | past_due | suspended | canceled | deleted, raw_status,
plan { code, name, price_cents }, courtesy, trial_ends_on, next_due_date, due_day, free_months,
suspended_at, cancel_requested_at, created_at, last_access_at,
term { signed_at, version }, auto_debit { status, brand, last4, next_at },
referral { code, referred_by, referrals_count }, team_members, billing { ... }, extra { ... },
invoices [{ external_id, reference, due_date, amount_cents,
            status: pending | paid | overdue | canceled | waived, waive_reason,
            paid_at, method: pix | boleto | card | manual, payment_url }]
```

No WebCash OS o snapshot vira: cliente (`customers`, criado ou casado pelo e-mail), conta
(`external_accounts`), assinatura e faturas espelhadas (`external_system_id`/`external_ref`).
Registros espelhados só mudam pelo sincronismo (trigger `guard_external_records`); a régua de
cobrança e a inadimplência do próprio WebCash ignoram contas de sistemas conectados, porque quem
cobra é o SaaS.

## Implementação de referência

BookWeb (`lusxk4/agendamentos`): `src/lib/webcash.server.ts`, rota `src/routes/api/webcash/v1.ts`,
migração `drizzle/migrations/0019_webcash_os.sql` (fila `webcash_fila` alimentada por triggers e
enviada pelo cron de 15 min).
