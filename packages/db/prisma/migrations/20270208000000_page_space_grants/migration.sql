CREATE TABLE "page_space_grants" (
  "pageId" TEXT NOT NULL REFERENCES "pages"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "spaceId" TEXT NOT NULL REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "interact" BOOLEAN NOT NULL DEFAULT false,
  "firstVersion" INTEGER NOT NULL,
  PRIMARY KEY ("pageId", "spaceId")
);
CREATE INDEX "page_space_grants_spaceId_pageId_idx" ON "page_space_grants"("spaceId", "pageId");
ALTER TABLE "page_space_grants" ENABLE ROW LEVEL SECURITY;
CREATE POLICY page_space_grants_system ON "page_space_grants" USING ((SELECT app_rls_bypass()));
