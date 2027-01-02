CREATE POLICY "attempts_system" ON "attempts" USING ((SELECT app_rls_bypass()));
