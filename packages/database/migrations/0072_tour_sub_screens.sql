-- Tour guiado por sub-etapa/aba: Meu Assistente ganha tour próprio nas Etapas 2
-- (Testar) e 3 (Publicar) e o Perfil ganha um na aba WhatsApp. As chaves antigas
-- ('assistente' = Etapa 1, 'perfil' = aba Dados) continuam valendo, então as
-- marcações já gravadas não quebram.
ALTER TABLE tour_views
  DROP CONSTRAINT tour_views_screen_check,
  ADD CONSTRAINT tour_views_screen_check CHECK (
    screen IN (
      'hoje',
      'conversas',
      'crm',
      'assistente',
      'assistente/testar',
      'assistente/publicar',
      'perfil',
      'perfil/whatsapp'
    )
  );
