-- Perfis de estabelecimento exigem o estabelecimento; os demais não podem tê-lo.
ALTER TABLE user_roles ADD CONSTRAINT user_roles_escopo_ck CHECK (
  (role IN ('MERCHANT_OPERATOR', 'MERCHANT_FINANCE') AND merchant_id IS NOT NULL)
  OR (role NOT IN ('MERCHANT_OPERATOR', 'MERCHANT_FINANCE') AND merchant_id IS NULL)
);
--> statement-breakpoint
ALTER TABLE merchants ADD CONSTRAINT merchants_cnpj_ck CHECK (cnpj ~ '^[0-9]{14}$');
--> statement-breakpoint
ALTER TABLE merchants ADD CONSTRAINT merchants_status_ck CHECK (status IN ('ACTIVE', 'SUSPENDED'));
--> statement-breakpoint
ALTER TABLE users ADD CONSTRAINT users_status_ck CHECK (status IN ('ACTIVE', 'DISABLED'));
--> statement-breakpoint
ALTER TABLE sites ADD CONSTRAINT sites_uf_ck CHECK (state ~ '^[A-Z]{2}$');
--> statement-breakpoint
ALTER TABLE sites ADD CONSTRAINT sites_cep_ck CHECK (postal_code ~ '^[0-9]{8}$');
--> statement-breakpoint
ALTER TABLE connectors ADD CONSTRAINT connectors_potencia_ck CHECK (max_power_w IS NULL OR max_power_w > 0);
