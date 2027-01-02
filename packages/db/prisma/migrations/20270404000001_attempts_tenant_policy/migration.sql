-- Create both policies before enforcing row security so existing traffic stays authorized.
CREATE POLICY "attempts_tenant" ON "attempts" USING (
  EXISTS (
    SELECT 1 FROM "runs" r
    WHERE r.id = "attempts"."runId"
      AND r."spaceId" = NULLIF(current_setting('app.space_id', true), '')
  )
);
