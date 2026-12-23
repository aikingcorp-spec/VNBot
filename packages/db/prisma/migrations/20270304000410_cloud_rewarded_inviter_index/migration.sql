CREATE INDEX CONCURRENTLY cloud_operations_rewarded_inviter ON phone_trial_grants ("rewardedInviterId") WHERE "rewardedInviterId" IS NOT NULL;
