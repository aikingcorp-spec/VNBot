-- A bot can be removed from any Space while its owner's grants span Spaces.
CREATE FUNCTION remove_deleted_bot_vault_grants() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  UPDATE public.vault_credentials
  -- An empty provider list permits all bots, so disable use when the last grant goes away.
  SET "providerBotIds" = array_remove("providerBotIds", OLD."id"),
      "policy" = CASE
        WHEN cardinality(array_remove("providerBotIds", OLD."id")) = 0 THEN 'off'
        ELSE "policy"
      END
  WHERE "userId" = OLD."userId" AND OLD."id" = ANY("providerBotIds");
  RETURN NULL;
END;
$$;
REVOKE EXECUTE ON FUNCTION remove_deleted_bot_vault_grants() FROM PUBLIC;

CREATE TRIGGER remove_deleted_bot_vault_grants
AFTER DELETE ON public.bots
FOR EACH ROW EXECUTE FUNCTION remove_deleted_bot_vault_grants();
