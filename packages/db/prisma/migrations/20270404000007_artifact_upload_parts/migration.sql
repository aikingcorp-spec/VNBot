CREATE TABLE "artifact_upload_parts" (
    "id" TEXT NOT NULL,
    "uploadId" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "partNumber" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "artifact_upload_parts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "artifact_upload_parts_uploadId_partNumber_key" UNIQUE ("uploadId", "partNumber"),
    CONSTRAINT "artifact_upload_parts_spaceId_fkey" FOREIGN KEY ("spaceId")
      REFERENCES "spaces"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
