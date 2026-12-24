-- Two roles, both created by src/db/setup.ts before migrations run:
--   agent_app       the login used by the API and the worker
--   agent_customer  no login; agent_app switches to it while handling one customer's message
--
-- While agent_customer is active, the database shows only rows for the brand and
-- phone set in app.brand and app.phone. A query that forgets its WHERE still
-- cannot see anyone else's order.

GRANT USAGE ON SCHEMA public TO agent_app, agent_customer;--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA public TO agent_app;--> statement-breakpoint
GRANT INSERT, UPDATE ON conversations, messages, refunds, handovers, sessions TO agent_app;--> statement-breakpoint
GRANT INSERT ON policies, decisions, model_calls TO agent_app;--> statement-breakpoint
GRANT DELETE ON sessions TO agent_app;--> statement-breakpoint
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO agent_app, agent_customer;--> statement-breakpoint

GRANT SELECT ON orders, refunds, handovers, messages, conversations, policies TO agent_customer;--> statement-breakpoint
-- Never the total, the phone or the item: a customer's message can only do these two things to an order.
GRANT UPDATE (status, cancelled_by_agent, delivery_address, updated_at) ON orders TO agent_customer;--> statement-breakpoint
GRANT INSERT ON refunds, handovers, decisions TO agent_customer;--> statement-breakpoint
GRANT UPDATE (last_event_id, times_asked) ON handovers TO agent_customer;--> statement-breakpoint
GRANT UPDATE ON messages, conversations TO agent_customer;--> statement-breakpoint

ALTER TABLE orders ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE refunds ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE handovers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE decisions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY app_all ON orders TO agent_app USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY app_all ON refunds TO agent_app USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY app_all ON handovers TO agent_app USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY app_all ON messages TO agent_app USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY app_all ON conversations TO agent_app USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY app_all ON decisions TO agent_app USING (true) WITH CHECK (true);--> statement-breakpoint

CREATE POLICY own_rows ON orders TO agent_customer USING (brand = current_setting('app.brand', true) AND phone = current_setting('app.phone', true));--> statement-breakpoint
CREATE POLICY own_rows ON refunds TO agent_customer USING (brand = current_setting('app.brand', true) AND phone = current_setting('app.phone', true));--> statement-breakpoint
CREATE POLICY own_rows ON handovers TO agent_customer USING (brand = current_setting('app.brand', true) AND phone = current_setting('app.phone', true));--> statement-breakpoint
CREATE POLICY own_rows ON messages TO agent_customer USING (brand = current_setting('app.brand', true) AND phone = current_setting('app.phone', true));--> statement-breakpoint
CREATE POLICY own_rows ON conversations TO agent_customer USING (brand = current_setting('app.brand', true) AND phone = current_setting('app.phone', true));--> statement-breakpoint
CREATE POLICY own_rows ON decisions FOR INSERT TO agent_customer WITH CHECK (brand = current_setting('app.brand', true) AND phone = current_setting('app.phone', true));
