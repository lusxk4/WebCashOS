-- =============================================================================
-- WebCash OS — Catálogo de permissões e roles modelo (dados de referência)
-- =============================================================================

insert into public.permissions (key, module, action, label, sort_order) values
  ('dashboard.view',        'dashboard',     'view',    'Ver dashboard', 10),
  ('customers.view',        'customers',     'view',    'Ver clientes', 20),
  ('customers.create',      'customers',     'create',  'Cadastrar clientes', 21),
  ('customers.edit',        'customers',     'edit',    'Editar clientes e registrar interações', 22),
  ('customers.delete',      'customers',     'delete',  'Excluir (arquivar) clientes', 23),
  ('customers.export',      'customers',     'export',  'Exportar clientes', 24),
  ('products.view',         'products',      'view',    'Ver produtos e planos', 30),
  ('products.create',       'products',      'create',  'Cadastrar produtos e planos', 31),
  ('products.edit',         'products',      'edit',    'Editar produtos e planos', 32),
  ('products.delete',       'products',      'delete',  'Excluir produtos e planos', 33),
  ('subscriptions.view',    'subscriptions', 'view',    'Ver assinaturas', 40),
  ('subscriptions.create',  'subscriptions', 'create',  'Criar assinaturas', 41),
  ('subscriptions.edit',    'subscriptions', 'edit',    'Alterar assinaturas', 42),
  ('subscriptions.delete',  'subscriptions', 'delete',  'Cancelar assinaturas', 43),
  ('subscriptions.export',  'subscriptions', 'export',  'Exportar assinaturas', 44),
  ('finance.view',          'finance',       'view',    'Ver faturas, pagamentos e lançamentos', 50),
  ('finance.create',        'finance',       'create',  'Emitir cobranças, registrar pagamentos e lançamentos', 51),
  ('finance.edit',          'finance',       'edit',    'Ajustar faturas não pagas', 52),
  ('finance.delete',        'finance',       'delete',  'Cancelar faturas sem pagamento', 53),
  ('finance.export',        'finance',       'export',  'Exportar dados financeiros', 54),
  ('finance.approve',       'finance',       'approve', 'Aprovar estornos', 55),
  ('delinquency.view',      'delinquency',   'view',    'Ver inadimplência', 60),
  ('delinquency.export',    'delinquency',   'export',  'Exportar inadimplência', 61),
  ('employees.view',        'employees',     'view',    'Ver funcionários', 70),
  ('employees.create',      'employees',     'create',  'Convidar e vincular funcionários', 71),
  ('employees.edit',        'employees',     'edit',    'Alterar cargo, role e status de funcionários', 72),
  ('employees.delete',      'employees',     'delete',  'Remover funcionários', 73),
  ('roles.view',            'roles',         'view',    'Ver roles e permissões', 80),
  ('roles.create',          'roles',         'create',  'Criar roles', 81),
  ('roles.edit',            'roles',         'edit',    'Editar roles', 82),
  ('roles.delete',          'roles',         'delete',  'Excluir roles', 83),
  ('reports.view',          'reports',       'view',    'Ver relatórios', 90),
  ('reports.export',        'reports',       'export',  'Exportar relatórios', 91),
  ('notifications.view',    'notifications', 'view',    'Receber notificações', 100),
  ('audit.view',            'audit',         'view',    'Ver auditoria da empresa', 110),
  ('audit.export',          'audit',         'export',  'Exportar auditoria', 111),
  ('integrations.view',     'integrations',  'view',    'Ver integrações', 120),
  ('integrations.edit',     'integrations',  'edit',    'Configurar integrações', 121),
  ('settings.view',         'settings',      'view',    'Ver configurações da empresa', 130),
  ('settings.edit',         'settings',      'edit',    'Alterar configurações da empresa', 131),
  ('lgpd.view',             'lgpd',          'view',    'Ver solicitações LGPD', 140),
  ('lgpd.create',           'lgpd',          'create',  'Registrar solicitações LGPD', 141),
  ('lgpd.approve',          'lgpd',          'approve', 'Executar anonimização (LGPD)', 142),
  ('lgpd.export',           'lgpd',          'export',  'Exportar dados de titulares', 143);

insert into public.roles (key, name, description, is_system) values
  ('company_admin', 'Administrador da empresa', 'Acesso administrativo completo à empresa vinculada.', true),
  ('manager',       'Gerente',                  'Gestão operacional, comercial e financeira, sem administração de acessos.', true),
  ('finance',       'Financeiro',               'Cobranças, pagamentos, inadimplência e relatórios financeiros.', true),
  ('sales',         'Comercial',                'Clientes, propostas e novas assinaturas.', true),
  ('support',       'Suporte',                  'Atendimento técnico e consulta de clientes e assinaturas.', true),
  ('attendance',    'Atendimento',              'Cadastro e atualização de clientes.', true),
  ('operational',   'Operacional',              'Consulta de clientes e produtos.', true);

-- Administrador: todas as permissões de empresa.
insert into public.role_permissions (role_id, permission_key)
select r.id, p.key from public.roles r cross join public.permissions p
where r.key = 'company_admin' and r.company_id is null;

insert into public.role_permissions (role_id, permission_key)
select r.id, x.key
from public.roles r
join (values
  ('manager', 'dashboard.view'), ('manager', 'customers.view'), ('manager', 'customers.create'),
  ('manager', 'customers.edit'), ('manager', 'customers.export'), ('manager', 'products.view'),
  ('manager', 'products.create'), ('manager', 'products.edit'), ('manager', 'subscriptions.view'),
  ('manager', 'subscriptions.create'), ('manager', 'subscriptions.edit'), ('manager', 'subscriptions.delete'),
  ('manager', 'subscriptions.export'), ('manager', 'finance.view'), ('manager', 'finance.create'),
  ('manager', 'finance.edit'), ('manager', 'finance.export'), ('manager', 'delinquency.view'),
  ('manager', 'delinquency.export'), ('manager', 'employees.view'), ('manager', 'roles.view'),
  ('manager', 'reports.view'), ('manager', 'reports.export'), ('manager', 'notifications.view'),
  ('manager', 'settings.view'),

  ('finance', 'dashboard.view'), ('finance', 'customers.view'), ('finance', 'products.view'),
  ('finance', 'subscriptions.view'), ('finance', 'subscriptions.create'), ('finance', 'subscriptions.edit'),
  ('finance', 'subscriptions.export'), ('finance', 'finance.view'), ('finance', 'finance.create'),
  ('finance', 'finance.edit'), ('finance', 'finance.export'), ('finance', 'delinquency.view'),
  ('finance', 'delinquency.export'), ('finance', 'reports.view'), ('finance', 'reports.export'),
  ('finance', 'notifications.view'),

  ('sales', 'dashboard.view'), ('sales', 'customers.view'), ('sales', 'customers.create'),
  ('sales', 'customers.edit'), ('sales', 'customers.export'), ('sales', 'products.view'),
  ('sales', 'subscriptions.view'), ('sales', 'subscriptions.create'), ('sales', 'reports.view'),
  ('sales', 'notifications.view'),

  ('support', 'customers.view'), ('support', 'customers.edit'), ('support', 'products.view'),
  ('support', 'subscriptions.view'), ('support', 'notifications.view'),

  ('attendance', 'customers.view'), ('attendance', 'customers.create'), ('attendance', 'customers.edit'),
  ('attendance', 'notifications.view'),

  ('operational', 'customers.view'), ('operational', 'products.view'), ('operational', 'notifications.view')
) as x(role_key, key) on x.role_key = r.key
where r.company_id is null;

insert into public.system_settings (key, value, description) values
  ('organization', jsonb_build_object('name', 'WebCash', 'legal_name', null, 'cnpj', null, 'logo_path', null, 'brand_color', '#4f46e5'),
   'Dados institucionais da WebCash'),
  ('retention', jsonb_build_object('audit_days', 1825, 'company_recovery_days', 30, 'webhook_days', 365, 'notification_days', 180),
   'Política de retenção de dados (dias)'),
  ('security', jsonb_build_object('step_up_max_age_seconds', 600, 'confirmation_max_attempts', 5, 'confirmation_lock_minutes', 15),
   'Políticas de segurança para operações críticas'),
  ('notifications', jsonb_build_object('email_enabled', false, 'whatsapp_enabled', false),
   'Canais de notificação externos');
