-- Liga a verificação em 2 etapas obrigatória para a equipe (o portal com MFA já está no ar).
-- Para desligar numa emergência: update public.ajustes set valor = 'false' where chave = 'exigir_mfa_equipe';
update public.ajustes set valor = 'true'::jsonb, atualizado_em = now() where chave = 'exigir_mfa_equipe';
