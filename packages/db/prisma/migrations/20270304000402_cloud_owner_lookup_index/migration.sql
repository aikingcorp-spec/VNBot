CREATE INDEX CONCURRENTLY cloud_operations_owner_lookup ON member ("userId", "createdAt", id) WHERE role = 'owner';
