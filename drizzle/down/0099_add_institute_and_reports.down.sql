-- Removes institute requests, provider costs and the "website" support topic (ADR-0096). DATA LOSS: requests that wait,
-- and typed costs. Institutes already made stay. Support requests about the website become "question".
-- Run by hand, then delete the 0099 row from drizzle.__drizzle_migrations.
DROP TABLE provider_costs, provider_institute_jobs;
ALTER TABLE support_requests DISABLE TRIGGER USER;
UPDATE support_requests SET topic = 'question' WHERE topic = 'website';
ALTER TABLE support_requests ENABLE TRIGGER USER;
ALTER TABLE support_requests DROP CONSTRAINT support_requests_topic_valid;
ALTER TABLE support_requests ADD CONSTRAINT support_requests_topic_valid CHECK (topic IN ('question', 'problem', 'training', 'data'));
