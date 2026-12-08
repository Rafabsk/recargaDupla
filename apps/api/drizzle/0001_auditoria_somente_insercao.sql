-- A trilha de auditoria é somente inserção: qualquer UPDATE ou DELETE falha.
CREATE FUNCTION audit_log_somente_insercao() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log é somente inserção (operação % bloqueada)', TG_OP;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_log_bloqueia_alteracao
BEFORE UPDATE OR DELETE ON audit_log
FOR EACH ROW EXECUTE FUNCTION audit_log_somente_insercao();
--> statement-breakpoint
CREATE TRIGGER audit_log_bloqueia_truncate
BEFORE TRUNCATE ON audit_log
FOR EACH STATEMENT EXECUTE FUNCTION audit_log_somente_insercao();
--> statement-breakpoint
-- O histórico de transições da sessão também é imutável.
CREATE TRIGGER session_transitions_bloqueia_alteracao
BEFORE UPDATE OR DELETE ON session_transitions
FOR EACH ROW EXECUTE FUNCTION audit_log_somente_insercao();
