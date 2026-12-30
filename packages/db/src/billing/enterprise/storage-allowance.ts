// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "../../generated/prisma/client.js";

function storageLimitExceeded() {
  return new ClientError(
    "CONFLICT",
    "Đã hết dung lượng lưu trữ. Hãy xóa tệp hoặc nâng gói để tiếp tục tải lên.",
    "STORAGE_LIMIT_EXCEEDED",
  );
}

export async function checkArtifactCapacity(
  prisma: Pick<PrismaClient, "$queryRaw">,
  spaceId: string,
  bytes: number,
) {
  const { usedBytes, limitBytes } = await spaceStorageUsage(prisma, spaceId);
  if (limitBytes !== null && (usedBytes > limitBytes || (bytes === 0 && usedBytes === limitBytes)))
    throw storageLimitExceeded();
}

/** What files use of the plan's allowance. `computerBytes`, what bot computers keep, is not part of it. */
export async function spaceStorageUsage(prisma: Pick<PrismaClient, "$queryRaw">, spaceId: string) {
  const [row] = await prisma.$queryRaw<
    { computerBytes: bigint; usedBytes: bigint; limitBytes: bigint | null }[]
  >`
    SELECT COALESCE(u."computerBytes",0) AS "computerBytes", COALESCE(u."usedBytes",0) AS "usedBytes", organization_storage_limit(s."organizationId") AS "limitBytes"
    FROM spaces s LEFT JOIN organization_storage u ON s."organizationId"=u."organizationId" WHERE s.id=${spaceId}`;
  if (!row) throw new ClientError("NOT_FOUND", "Không tìm thấy Không gian.");
  const fileBytes = Number(row.usedBytes - row.computerBytes);
  return {
    usedBytes: fileBytes,
    computerBytes: Number(row.computerBytes),
    fileBytes,
    limitBytes: row.limitBytes === null ? null : Number(row.limitBytes),
  };
}
