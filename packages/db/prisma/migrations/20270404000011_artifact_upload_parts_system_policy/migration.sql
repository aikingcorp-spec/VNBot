CREATE POLICY "artifact_upload_parts_system" ON "artifact_upload_parts" USING ((SELECT app_rls_bypass()));
