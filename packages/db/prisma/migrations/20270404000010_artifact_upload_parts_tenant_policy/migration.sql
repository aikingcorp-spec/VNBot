CREATE POLICY "artifact_upload_parts_tenant" ON "artifact_upload_parts"
    USING ("spaceId" = NULLIF(current_setting('app.space_id', true), ''));
