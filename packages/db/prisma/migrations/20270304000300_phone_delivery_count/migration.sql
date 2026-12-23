BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE phone_verification_challenges ADD COLUMN "deliveryPending" boolean NOT NULL DEFAULT false;

COMMIT;
