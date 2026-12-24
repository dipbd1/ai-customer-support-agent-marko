import { loadConfig } from "../config.ts";
import { install } from "./install.ts";

const config = loadConfig();
const done = await install({
  adminUrl: config.DATABASE_ADMIN_URL,
  appUrl: config.DATABASE_URL,
  staffPassword: config.STAFF_PASSWORD,
});
console.log(`Database ready. ${done.ordersAdded} orders and ${done.users} approvers added.`);
if (!config.STAFF_PASSWORD) console.log("STAFF_PASSWORD is not set, so no approver logins were created.");
