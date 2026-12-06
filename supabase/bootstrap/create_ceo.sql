-- =============================================================================
-- Bootstrap do CEO — execute MANUALMENTE no SQL Editor do Supabase (papel postgres).
-- Nunca rode isso pela aplicação. Ninguém pode se autopromover a CEO pela API.
--
-- Pré-requisito: crie o usuário em Authentication → Users → "Add user"
-- (marque "Auto Confirm User") com uma senha forte.
-- =============================================================================

-- 1) Promove o usuário a CEO
select private.bootstrap_ceo('ceo@suaempresa.com.br');

-- 2) Define a senha especial de confirmação (operações críticas). Mínimo 12 caracteres,
--    com maiúsculas, minúsculas, números e símbolos. DIFERENTE da senha de login.
--    (Alternativa: definir depois em Minha conta → Senha especial de confirmação, após ativar o MFA.)
select private.set_ceo_confirmation_password('ceo@suaempresa.com.br', 'Troque#Esta#Senha#2026');

-- 3) No primeiro login, o app exigirá a configuração do MFA (TOTP) antes de liberar o acesso.

-- Para remover um CEO (operação crítica, somente servidor):
-- select private.revoke_ceo('email@dominio');
